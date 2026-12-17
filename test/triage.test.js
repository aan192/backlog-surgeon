'use strict';
const test = require('node:test');
const assert = require('node:assert');
const {
  similarity, clusterDuplicates, findStale, suggestPriority, triageReport,
} = require('../src/lib/triage');

const NOW = Date.parse('2026-12-11T00:00:00Z');
const daysAgo = (d) => new Date(NOW - d * 86400000).toISOString();
const issue = (over) => ({
  key: 'KAN-1', summary: '', description: '', status: 'To Do',
  statusCategory: 'new', priority: 'Medium', assignee: 'Ana',
  labels: [], created: daysAgo(10), updated: daysAgo(1),
  links: [], commentCount: 0, votes: 0, watchers: 0, ...over,
});

const seeded = [
  issue({ key: 'KAN-1', summary: 'Login button does nothing on Safari',
    description: 'Clicking login on Safari 17 does not submit the form', created: daysAgo(90) }),
  issue({ key: 'KAN-2', summary: 'Safari login button broken, form not submitted',
    description: 'Login form does nothing when clicking the button in Safari', created: daysAgo(80) }),
  issue({ key: 'KAN-3', summary: 'Add dark mode to settings page', created: daysAgo(200),
    updated: daysAgo(120), assignee: null }),
  issue({ key: 'KAN-4', summary: 'Payment webhook retries forever',
    links: [{ type: 'Blocks', key: 'KAN-5' }, { type: 'Blocks', key: 'KAN-6' }],
    votes: 6, watchers: 5, commentCount: 9 }),
  issue({ key: 'KAN-5', summary: 'Checkout totals wrong for coupons', updated: daysAgo(2) }),
  issue({ key: 'KAN-6', summary: 'Old experiment cleanup', created: daysAgo(300),
    updated: daysAgo(200), assignee: null, priority: 'High' }),
  issue({ key: 'KAN-7', summary: 'Done thing', status: 'Done', statusCategory: 'done',
    updated: daysAgo(100), assignee: null }),
];

test('similarity: near-duplicate titles score high, unrelated low', () => {
  assert.ok(similarity(seeded[0], seeded[1]) >= 0.45);
  assert.ok(similarity(seeded[0], seeded[2]) < 0.2);
});

test('clusterDuplicates groups KAN-1/KAN-2, canonical is oldest', () => {
  const clusters = clusterDuplicates(seeded);
  assert.strictEqual(clusters.length, 1);
  assert.strictEqual(clusters[0].canonical, 'KAN-1');
  assert.deepStrictEqual(clusters[0].duplicates, ['KAN-2']);
  assert.ok(clusters[0].evidence[0].similarity >= 0.45);
});

test('findStale flags idle unassigned, skips done and fresh', () => {
  const stale = findStale(seeded, { staleDays: 30, now: NOW });
  const keys = stale.map((s) => s.key);
  assert.ok(keys.includes('KAN-3') && keys.includes('KAN-6'));
  assert.ok(!keys.includes('KAN-7') && !keys.includes('KAN-5'));
  assert.strictEqual(stale[0].score, 100);
  const k6 = stale.find((s) => s.key === 'KAN-6');
  assert.strictEqual(k6.suggestion, 'close-or-assign');
  assert.ok(k6.reasons.includes('unassigned'));
});

test('suggestPriority raises blockers with demand, lowers idle unassigned', () => {
  const up = suggestPriority(seeded[3], { now: NOW });
  assert.strictEqual(up.suggestedPriority, 'Highest');
  assert.ok(up.reasons.some((r) => r.includes('blocks 2')));
  const down = suggestPriority(seeded[5], { now: NOW });
  assert.strictEqual(down.currentPriority, 'High');
  assert.strictEqual(down.suggestedPriority, 'Low');
  assert.strictEqual(suggestPriority(seeded[4], { now: NOW }), null);
});

test('triageReport totals are consistent', () => {
  const r = triageReport(seeded, { now: NOW });
  assert.strictEqual(r.totals.scanned, 7);
  assert.strictEqual(r.totals.open, 6);
  assert.strictEqual(r.totals.unassigned, 2);
  assert.strictEqual(r.totals.duplicateClusters, 1);
  assert.strictEqual(r.totals.stale, 2);
});
