'use strict';
/** Jira REST helpers via @forge/api. Reads asApp; writes asUser so every
 *  change is attributed to the human who confirmed it. */
const api = require('@forge/api').default;
const { route } = require('@forge/api');

const FIELDS = [
  'summary', 'description', 'status', 'priority', 'assignee', 'labels',
  'created', 'updated', 'issuelinks', 'comment', 'votes', 'watches',
].join(',');

function adfToText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  let out = node.text || '';
  for (const child of node.content || []) out += ` ${adfToText(child)}`;
  return out.trim();
}

function normalize(issue) {
  const f = issue.fields || {};
  return {
    key: issue.key,
    summary: f.summary || '',
    description: adfToText(f.description),
    status: f.status ? f.status.name : '',
    statusCategory: f.status && f.status.statusCategory
      ? f.status.statusCategory.key : 'indeterminate',
    priority: f.priority ? f.priority.name : 'Medium',
    assignee: f.assignee ? f.assignee.displayName : null,
    labels: f.labels || [],
    created: f.created,
    updated: f.updated,
    links: (f.issuelinks || []).map((l) => ({
      type: l.type ? l.type.name : 'relates',
      key: (l.outwardIssue || l.inwardIssue || {}).key,
    })).filter((l) => l.key),
    commentCount: f.comment ? f.comment.total : 0,
    votes: f.votes ? f.votes.votes : 0,
    watchers: f.watches ? f.watches.watchCount : 0,
  };
}

async function searchIssues(jql, maxResults = 200) {
  const issues = [];
  let nextPageToken = '';
  while (issues.length < maxResults) {
    const pageSize = Math.min(50, maxResults - issues.length);
    const tokenParam = nextPageToken ? `&nextPageToken=${nextPageToken}` : '';
    // eslint-disable-next-line no-await-in-loop
    const res = await api.asApp().requestJira(
      route`/rest/api/3/search/jql?jql=${jql}&maxResults=${pageSize}&fields=${FIELDS}${tokenParam}`,
    );
    if (!res.ok) throw new Error(`Jira search failed: ${res.status} ${await res.text()}`);
    // eslint-disable-next-line no-await-in-loop
    const data = await res.json();
    issues.push(...data.issues.map(normalize));
    if (!data.nextPageToken || data.issues.length === 0) break;
    nextPageToken = data.nextPageToken;
  }
  return issues;
}

function projectIssues(projectKey, maxResults) {
  return searchIssues(
    `project = "${projectKey}" AND statusCategory != Done ORDER BY updated ASC`,
    maxResults,
  );
}

/**
 * Apply ONE human-confirmed change as the confirming user.
 * change: { key, addLabels?: string[], priority?: string, comment?: string }
 */
async function applyChange(change) {
  const fields = {};
  if (change.priority) fields.priority = { name: change.priority };
  const update = {};
  if (change.addLabels && change.addLabels.length) {
    update.labels = change.addLabels.map((label) => ({ add: label }));
  }
  if (Object.keys(fields).length || Object.keys(update).length) {
    const res = await api.asUser().requestJira(route`/rest/api/3/issue/${change.key}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields, update }),
    });
    if (!res.ok) throw new Error(`Update ${change.key} failed: ${res.status} ${await res.text()}`);
  }
  if (change.comment) {
    const res = await api.asUser().requestJira(route`/rest/api/3/issue/${change.key}/comment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        body: {
          type: 'doc', version: 1,
          content: [{ type: 'paragraph', content: [{ type: 'text', text: change.comment }] }],
        },
      }),
    });
    if (!res.ok) throw new Error(`Comment ${change.key} failed: ${res.status} ${await res.text()}`);
  }
  return { key: change.key, applied: true };
}

module.exports = { searchIssues, projectIssues, applyChange, normalize, adfToText };
