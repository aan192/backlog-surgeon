import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Text, Heading, Stack, Button, Lozenge, Spinner, SectionMessage,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const App = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [applied, setApplied] = useState('');

  useEffect(() => {
    invoke('getTriage')
      .then(setData)
      .catch((e) => setError(String(e.message || e)));
  }, []);

  if (error) return <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>;
  if (!data) return <Spinner />;

  const { totals, duplicates, stale, priorityDraft, projectStaleTop } = data;

  const confirmPriority = async () => {
    setBusy(true);
    try {
      await invoke('applyChanges', {
        changes: [{
          key: data.issueKey,
          priority: priorityDraft.suggestedPriority,
          addLabels: ['backlog-surgeon'],
          comment: `Backlog Surgeon: priority ${priorityDraft.currentPriority} -> `
            + `${priorityDraft.suggestedPriority} (${priorityDraft.reasons.join('; ')}). `
            + 'Confirmed by a human in the issue panel.',
        }],
      });
      setApplied(`Priority set to ${priorityDraft.suggestedPriority}.`);
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack space="space.200">
      <Heading size="small">Backlog Surgeon</Heading>
      <Text>
        {`Project ${data.projectKey}: ${totals.open} open, ${totals.unassigned} unassigned, `
          + `${totals.duplicateIssues} likely duplicates in ${totals.duplicateClusters} clusters, `
          + `${totals.stale} stale.`}
      </Text>

      {duplicates.length > 0 && (
        <Stack space="space.100">
          <Lozenge appearance="moved">Possible duplicate</Lozenge>
          {duplicates.map((c) => (
            <Text key={c.canonical}>
              {`Cluster: ${c.issues.map((i) => i.key).join(', ')} — oldest is ${c.canonical}. `
                + 'Ask the Backlog Surgeon agent to review before closing anything.'}
            </Text>
          ))}
        </Stack>
      )}

      {stale.length > 0 && (
        <Stack space="space.100">
          <Lozenge appearance="removed">Stale</Lozenge>
          <Text>{`${stale[0].reasons.join('; ')} (score ${stale[0].score}/100).`}</Text>
        </Stack>
      )}

      {priorityDraft && !applied && (
        <Stack space="space.100">
          <Text>
            {`Priority draft: ${priorityDraft.currentPriority} -> ${priorityDraft.suggestedPriority} `
              + `(${priorityDraft.reasons.join('; ')}). Nothing changes until you confirm.`}
          </Text>
          <Button appearance="primary" isDisabled={busy} onClick={confirmPriority}>
            Confirm priority change
          </Button>
        </Stack>
      )}
      {applied && <SectionMessage appearance="success"><Text>{applied}</Text></SectionMessage>}

      {projectStaleTop.length > 0 && (
        <Stack space="space.050">
          <Heading size="xsmall">Stalest in project</Heading>
          {projectStaleTop.map((s) => (
            <Text key={s.key}>{`${s.key} — idle ${s.idleDays}d, score ${s.score}`}</Text>
          ))}
        </Stack>
      )}
    </Stack>
  );
};

ForgeReconciler.render(<App />);
