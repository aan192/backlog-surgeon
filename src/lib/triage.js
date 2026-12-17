'use strict';
/**
 * Backlog Surgeon — pure triage logic (no Forge imports, unit-testable).
 *
 * Issue shape used everywhere (normalized from Jira REST):
 * {
 *   key, summary, description, status, statusCategory, priority,
 *   assignee (displayName|null), labels[], created (ISO), updated (ISO),
 *   links: [{type, key}], commentCount, votes, watchers
 * }
 */

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with',
  'is', 'are', 'be', 'when', 'after', 'before', 'not', 'no', 'it', 'this',
  'that', 'from', 'at', 'by', 'as', 'into', 'user', 'users', 'page',
]);

function tokenize(text) {
  if (!text) return new Set();
  return new Set(
    String(text)
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/[\s-]+/)
      .filter((t) => t.length > 2 && !STOPWORDS.has(t)),
  );
}

function jaccard(a, b) {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter += 1;
  return inter / (a.size + b.size - inter);
}

/** Similarity of two issues: title tokens dominate, description supports. */
function similarity(issueA, issueB) {
  const titleSim = jaccard(tokenize(issueA.summary), tokenize(issueB.summary));
  const bodySim = jaccard(
    tokenize(`${issueA.summary} ${issueA.description || ''}`),
    tokenize(`${issueB.summary} ${issueB.description || ''}`),
  );
  return Math.round((0.7 * titleSim + 0.3 * bodySim) * 1000) / 1000;
}

/**
 * Cluster likely duplicates with union-find over pairwise similarity.
 * Returns clusters of size >= 2, each sorted oldest-first (canonical = first).
 */
function clusterDuplicates(issues, threshold = 0.45) {
  const parent = issues.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const pairs = [];
  for (let i = 0; i < issues.length; i += 1) {
    for (let j = i + 1; j < issues.length; j += 1) {
      const sim = similarity(issues[i], issues[j]);
      if (sim >= threshold) {
        pairs.push({ a: issues[i].key, b: issues[j].key, similarity: sim });
        parent[find(i)] = find(j);
      }
    }
  }
  const groups = new Map();
  issues.forEach((issue, i) => {
    const root = find(i);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(issue);
  });
  return [...groups.values()]
    .filter((g) => g.length >= 2)
    .map((g) => {
      const sorted = [...g].sort((x, y) => Date.parse(x.created) - Date.parse(y.created));
      return {
        canonical: sorted[0].key,
        duplicates: sorted.slice(1).map((d) => d.key),
        issues: sorted.map((d) => ({ key: d.key, summary: d.summary, status: d.status })),
        evidence: pairs.filter(
          (p) => sorted.some((s) => s.key === p.a) && sorted.some((s) => s.key === p.b),
        ),
      };
    })
    .sort((a, b) => b.duplicates.length - a.duplicates.length);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Stale = open, untouched for `staleDays`, with a 0-100 staleness score and
 * human-readable reasons. Unassigned and unlinked issues score higher:
 * nobody owns them and nothing depends on them.
 */
function findStale(issues, { staleDays = 30, now = Date.now() } = {}) {
  return issues
    .filter((i) => i.statusCategory !== 'done')
    .map((issue) => {
      const ageDays = Math.floor((now - Date.parse(issue.created)) / DAY_MS);
      const idleDays = Math.floor((now - Date.parse(issue.updated)) / DAY_MS);
      if (idleDays < staleDays) return null;
      const reasons = [`no update in ${idleDays} days`];
      let score = Math.min(50, idleDays);
      if (!issue.assignee) { score += 25; reasons.push('unassigned'); }
      if (!issue.links || issue.links.length === 0) { score += 10; reasons.push('no linked issues'); }
      if (!issue.commentCount) { score += 10; reasons.push('no comments'); }
      if (ageDays > 180) { score += 5; reasons.push(`open for ${ageDays} days`); }
      return {
        key: issue.key, summary: issue.summary, status: issue.status,
        assignee: issue.assignee, ageDays, idleDays,
        score: Math.min(100, score), reasons,
        suggestion: !issue.assignee && idleDays >= staleDays * 2
          ? 'close-or-assign' : 'review',
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score);
}

const PRIORITY_ORDER = ['Lowest', 'Low', 'Medium', 'High', 'Highest'];

/**
 * Draft a priority from observable signals only (never invents impact):
 * blocking links, votes/watchers, comment activity, age without progress.
 * Returns null when signals agree with the current priority.
 */
function suggestPriority(issue, { now = Date.now() } = {}) {
  const reasons = [];
  let points = 0;
  const blocks = (issue.links || []).filter((l) => /block/i.test(l.type)).length;
  if (blocks > 0) { points += 2 * blocks; reasons.push(`blocks ${blocks} issue(s)`); }
  const demand = (issue.votes || 0) + (issue.watchers || 0);
  if (demand >= 10) { points += 2; reasons.push(`${demand} votes/watchers`); }
  else if (demand >= 4) { points += 1; reasons.push(`${demand} votes/watchers`); }
  if ((issue.commentCount || 0) >= 8) { points += 1; reasons.push(`${issue.commentCount} comments`); }
  const idleDays = Math.floor((now - Date.parse(issue.updated)) / DAY_MS);
  if (idleDays >= 90 && !issue.assignee) { points -= 1; reasons.push(`idle ${idleDays} days, unassigned`); }

  const currentIdx = Math.max(0, PRIORITY_ORDER.indexOf(issue.priority || 'Medium'));
  const targetIdx = Math.max(0, Math.min(PRIORITY_ORDER.length - 1, 2 + points));
  if (targetIdx === currentIdx) return null;
  return {
    key: issue.key, summary: issue.summary,
    currentPriority: PRIORITY_ORDER[currentIdx],
    suggestedPriority: PRIORITY_ORDER[targetIdx],
    reasons,
  };
}

/** Full triage report over a project's open issues. */
function triageReport(issues, opts = {}) {
  const open = issues.filter((i) => i.statusCategory !== 'done');
  const duplicates = clusterDuplicates(open, opts.threshold);
  const stale = findStale(open, opts);
  const priorityDrafts = open.map((i) => suggestPriority(i, opts)).filter(Boolean);
  const unassigned = open.filter((i) => !i.assignee);
  return {
    generatedAt: new Date(opts.now || Date.now()).toISOString(),
    totals: {
      scanned: issues.length, open: open.length,
      unassigned: unassigned.length,
      duplicateClusters: duplicates.length,
      duplicateIssues: duplicates.reduce((n, c) => n + c.duplicates.length, 0),
      stale: stale.length, priorityDrafts: priorityDrafts.length,
    },
    duplicates, stale, priorityDrafts,
    unassigned: unassigned.map((i) => ({ key: i.key, summary: i.summary, status: i.status })),
  };
}

module.exports = {
  tokenize, jaccard, similarity, clusterDuplicates,
  findStale, suggestPriority, triageReport, PRIORITY_ORDER,
};
