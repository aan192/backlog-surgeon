# Backlog Surgeon — Rovo triage agent for Jira

Atlassian Codegeist 2026 entry (Apps for Software Teams + Best Agents bonus lane).

Backlog Surgeon scans a Jira project and does the triage nobody has time for:
clusters likely **duplicates** with similarity evidence, surfaces **stale and
unassigned** issues with a staleness score and reasons, and **drafts priority
changes** from observable signals only (blocking links, votes/watchers,
comment activity, long idle + unassigned). It **never changes anything
silently**: labels/priority/comments are applied only after a human confirms
the exact list, and writes run `asUser` so Jira history shows who approved.

Two surfaces, one engine:

- **Rovo agent** (`rovo:agent`) with five reusable **`rovo:action`** tools —
  `triageScan`, `findDuplicates`, `findStaleIssues`, `draftPriorities`,
  `applyTriageChanges` — so other agents can invoke them too.
- **Jira issue panel** (UI Kit) showing this issue's duplicate cluster,
  staleness, and priority draft, with a confirm button as the human gate.

No Forge LLM API calls: reasoning happens in the Rovo agent prompt, evidence
comes from deterministic actions (`src/lib/triage.js`, unit-tested). Cost: zero.

## Install & test (judges)

1. Open the installation link from the Devpost submission and install
   **Backlog Surgeon** on your Jira Cloud site (scopes: `read:jira-work`,
   `write:jira-work`).
2. Open any Jira project with a few open issues (a project with 10+ issues,
   ideally with an obvious duplicate pair and an old unassigned issue, shows
   it best). Note the project key, e.g. `KAN`.
3. Open **Rovo Chat**, pick the **Backlog Surgeon** agent, and ask:
   `Triage project KAN for me`. Review the grouped findings and evidence.
4. Ask it to draft priority changes; confirm the exact list in chat; only
   then does it apply labels/priority and leave an explanatory comment.
5. Open any issue in the project: the **Backlog Surgeon** panel shows that
   issue's cluster/staleness/priority draft, with its own confirm button.

## Develop

```bash
npm install
npm test            # unit tests for clustering/stale/priority logic
forge register      # first time only — writes the real app id into manifest.yml
forge deploy
forge install       # pick your Jira site
forge tunnel        # local dev with live reload of functions
```

Requires a free Atlassian Cloud developer site and `forge login` with an
Atlassian API token. Node 22.

## Layout

- `manifest.yml` — `rovo:agent` + 5× `rovo:action` + `jira:issuePanel`
- `src/index.js` — action handlers + UI resolver (human-confirmation gate)
- `src/lib/triage.js` — pure logic: token similarity, union-find duplicate
  clustering, staleness scoring, signal-based priority drafts
- `src/lib/jira.js` — Jira REST via `@forge/api` (reads `asApp`, writes `asUser`)
- `src/frontend/index.jsx` — UI Kit issue panel
- `test/triage.test.js` — seeded-issue unit tests (`node --test`)

## Demo video outline (< 5 min, YouTube)

- 0:00–0:30 — The problem: a real backlog (duplicates, zombie issues, wrong
  priorities) and what manual triage costs a team lead every week.
- 0:30–1:00 — Install from the installation link; open Rovo Chat, pick
  Backlog Surgeon.
- 1:00–2:30 — "Triage project KAN": totals, duplicate cluster with
  similarity evidence, stale list with reasons. Point out nothing changed yet.
- 2:30–3:45 — Priority drafts with reasons; human confirms the exact list;
  agent applies; show the issue history/comment proving who approved.
- 3:45–4:30 — Issue panel view: same engine inside Jira, confirm button.
- 4:30–5:00 — Recap: reusable actions for other agents, zero LLM cost,
  human gate by design.
