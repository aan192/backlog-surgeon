'use strict';
/**
 * Backlog Surgeon — Forge handlers.
 * Rovo actions (reusable tools for any agent) + UI Kit issue-panel resolver.
 * No Forge LLM API calls: reasoning happens in the Rovo agent prompt,
 * evidence comes from these deterministic actions. Cost stays zero.
 * Writes happen ONLY through applyTriageChanges, after human confirmation,
 * and run asUser so Jira history shows who approved each change.
 */
const Resolver = require('@forge/resolver').default;
const { projectIssues, searchIssues, applyChange } = require('./lib/jira');
const {
  triageReport, clusterDuplicates, findStale, suggestPriority,
} = require('./lib/triage');

function requireProject(payload) {
  const projectKey = payload && payload.projectKey;
  if (!projectKey || !/^[A-Z][A-Z0-9_]*$/.test(projectKey)) {
    throw new Error('projectKey is required (e.g. "KAN")');
  }
  return projectKey;
}

/** rovo:action — full triage scan of a project. */
async function triageScan(payload) {
  const projectKey = requireProject(payload);
  const issues = await projectIssues(projectKey, payload.maxResults || 200);
  return { projectKey, ...triageReport(issues, { staleDays: payload.staleDays || 30 }) };
}

/** rovo:action — duplicate clusters only. */
async function findDuplicates(payload) {
  const projectKey = requireProject(payload);
  const issues = await projectIssues(projectKey, payload.maxResults || 200);
  return { projectKey, clusters: clusterDuplicates(issues, payload.threshold) };
}

/** rovo:action — stale issues only. */
async function findStaleIssues(payload) {
  const projectKey = requireProject(payload);
  const issues = await projectIssues(projectKey, payload.maxResults || 200);
  return { projectKey, stale: findStale(issues, { staleDays: payload.staleDays || 30 }) };
}

/** rovo:action — priority drafts with evidence for one issue or a project. */
async function draftPriorities(payload) {
  if (payload && payload.issueKey) {
    const issues = await searchIssues(`key = "${payload.issueKey}"`, 1);
    if (!issues.length) throw new Error(`Issue ${payload.issueKey} not found`);
    return { drafts: [suggestPriority(issues[0])].filter(Boolean) };
  }
  const projectKey = requireProject(payload);
  const issues = await projectIssues(projectKey, payload.maxResults || 200);
  return {
    projectKey,
    drafts: issues.map((i) => suggestPriority(i)).filter(Boolean),
  };
}

/**
 * rovo:action — apply human-confirmed changes.
 * The agent prompt must show the plan and get explicit human approval in
 * chat before calling this; the issue panel enforces the same gate in UI.
 */
async function applyTriageChanges(payload) {
  // Rovo action inputs only support scalar types, so the agent sends the
  // confirmed list as a JSON string; the issue panel sends a real array.
  let changes = (payload && payload.changes) || [];
  if (typeof changes === 'string') {
    try { changes = JSON.parse(changes); } catch (e) {
      throw new Error('changes must be a JSON array string of confirmed changes');
    }
  }
  if (!Array.isArray(changes) || changes.length === 0) {
    throw new Error('changes[] is required — nothing is applied without an explicit list');
  }
  if (changes.length > 50) throw new Error('At most 50 changes per call');
  const results = [];
  for (const change of changes) {
    if (!change.key) throw new Error('Every change needs an issue key');
    // eslint-disable-next-line no-await-in-loop
    results.push(await applyChange(change));
  }
  return { applied: results.length, results };
}

/** UI Kit resolver for the Jira issue panel. */
const resolver = new Resolver();
resolver.define('getTriage', async ({ context }) => {
  const projectKey = context.extension.project.key;
  const issueKey = context.extension.issue.key;
  const issues = await projectIssues(projectKey, 200);
  const report = triageReport(issues);
  const mine = issues.find((i) => i.key === issueKey);
  return {
    projectKey, issueKey, totals: report.totals,
    duplicates: report.duplicates.filter((c) => c.issues.some((i) => i.key === issueKey)),
    stale: report.stale.filter((s) => s.key === issueKey),
    priorityDraft: mine ? suggestPriority(mine) : null,
    projectStaleTop: report.stale.slice(0, 5),
    projectDuplicates: report.duplicates.slice(0, 5),
  };
});
resolver.define('applyChanges', async ({ payload }) => applyTriageChanges(payload));

exports.triageScan = triageScan;
exports.findDuplicates = findDuplicates;
exports.findStaleIssues = findStaleIssues;
exports.draftPriorities = draftPriorities;
exports.applyTriageChanges = applyTriageChanges;
exports.handler = resolver.getDefinitions();
