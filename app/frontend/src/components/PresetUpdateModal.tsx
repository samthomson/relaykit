import { useEffect, useState } from 'react';
import { Badge, Button, Group, Modal, Paper, Stack, Text } from '@mantine/core';
import { RubixLoader, RubixLoaderColor } from '@samthomson/rubix-loader';
import { toast } from 'sonner';
import { trpc } from '../trpc';
import { type PresetUpdateDiff } from '../../../shared/preset-events';

export const PresetUpdateModal = ({
  opened,
  composeId,
  serviceLabel,
  onClose,
  onUpdated,
}: {
  opened: boolean;
  composeId: string | null;
  serviceLabel: string;
  onClose: () => void;
  onUpdated: () => void;
}) => {
  const [diff, setDiff] = useState<PresetUpdateDiff | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);

  useEffect(() => {
    if (!opened || !composeId) return;
    let alive = true;
    setDiff(null);
    setError(null);
    const load = async () => {
      try {
        const result = await trpc.getPresetUpdateDiff.query({ composeId });
        if (alive) setDiff(result);
      } catch (e: unknown) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      }
    };
    void load();
    return () => {
      alive = false;
    };
  }, [opened, composeId]);

  const applyUpdate = async () => {
    if (!composeId) return;
    setApplying(true);
    try {
      const result = await trpc.updatePreset.mutate({ composeId });
      toast.success(result.message);
      onUpdated();
    } catch (e: unknown) {
      toast.error(`update failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setApplying(false);
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size="82vw"
      centered
      title={`update ${serviceLabel}`}
      styles={{ body: { maxHeight: '85vh', overflow: 'auto' } }}
    >
      {error ? (
        <Text c="red" size="sm">{error}</Text>
      ) : !diff ? (
        <Stack align="center" gap="sm" py="xl">
          <RubixLoader size={96} colors={[RubixLoaderColor.RelayKit]} speed={1.35} />
          <Text size="sm" c="dimmed">fetching release…</Text>
        </Stack>
      ) : (
        <Stack gap="md">
          <Group gap="xs" wrap="wrap">
            <Badge variant="light" color="orange" size="sm">update available → v{diff.newVersion}</Badge>
            {diff.notes && <Text size="sm" c="dimmed">{diff.notes}</Text>}
          </Group>
          <Group gap="md" align="flex-start" wrap="nowrap">
            <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
              <Text size="xs" tt="uppercase" fw={500} c="dimmed">running compose</Text>
              <Paper withBorder p="sm" style={{ overflow: 'auto', maxHeight: '40vh' }}>
                <pre style={{ margin: 0, fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{diff.current}</pre>
              </Paper>
            </Stack>
            <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
              <Text size="xs" tt="uppercase" fw={500} c="dimmed">v{diff.newVersion} compose</Text>
              <Paper withBorder p="sm" style={{ overflow: 'auto', maxHeight: '40vh' }}>
                <pre style={{ margin: 0, fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{diff.next}</pre>
              </Paper>
            </Stack>
          </Group>
          <Text size="xs" c="dimmed">config values are kept · data volumes preserved · domains re-synced</Text>
          <Group justify="flex-end">
            <Button variant="subtle" color="relaykit" onClick={onClose}>later</Button>
            <Button color="relaykit" loading={applying} onClick={() => void applyUpdate()}>update + redeploy</Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
};
