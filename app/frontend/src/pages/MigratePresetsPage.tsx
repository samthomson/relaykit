import { useEffect, useState } from 'react';
import { Badge, Group, Paper, Stack, Text } from '@mantine/core';
import { RubixLoader, RubixLoaderColor } from '@samthomson/rubix-loader';
import { toast } from 'sonner';
import { trpc } from '../trpc';
import { CopyControl } from '../components/CopyControl';
import type { BundledPresetMigration } from '../../../shared/preset-events';

const copy = (text: string) => {
  navigator.clipboard.writeText(text);
  toast.success('copied');
};

const FieldRow = ({ label, value }: { label: string; value: string | null }) => (
  <Group justify="space-between" gap="sm" wrap="nowrap" w="100%">
    <Text size="xs" c="dimmed" style={{ width: 90, flexShrink: 0 }}>{label}</Text>
    <Text size="sm" ff="monospace" style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{value ?? '—'}</Text>
    {value && <CopyControl text={value} onCopy={copy} />}
  </Group>
);

/** TEMP bootstrap worksheet: every bundled preset's create-page fields, prefilled — copy/paste into create, publish. */
export const MigratePresetsPage = () => {
  const [presets, setPresets] = useState<BundledPresetMigration[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      try {
        setPresets(await trpc.bundledPresetMigration.query());
        setError(null);
      } catch (e: unknown) {
        setError(e instanceof Error ? e.message : String(e));
      }
    };
    void load();
  }, []);

  if (error) return <Text c="red" size="sm">{error}</Text>;
  if (!presets) {
    return (
      <Stack align="center" gap="sm" py="xl">
        <RubixLoader size={96} colors={[RubixLoaderColor.RelayKit]} speed={1.35} />
        <Text size="sm" c="dimmed">loading presets…</Text>
      </Stack>
    );
  }

  return (
    <Stack gap="md" maw={960}>
      <Text size="sm" c="dimmed">
        temp worksheet: for each bundled preset below, copy its fields into the create page and publish —
        then delete the bundled copy from the picker by removing its dir from app/presets/.
      </Text>
      {presets.map((preset) => (
        <Paper key={preset.id} withBorder p="md">
          <Stack gap="xs">
            <Group justify="space-between" wrap="wrap">
              <Group gap="xs">
                <Text fw={600} size="sm">{preset.emoji ? `${preset.emoji} ` : ''}{preset.name}</Text>
                <Text size="xs" c="dimmed">{preset.id}</Text>
              </Group>
              <Badge variant="light" color="relaykit" size="sm">v{preset.version}</Badge>
            </Group>
            <FieldRow label="name" value={preset.name} />
            <FieldRow label="type" value={preset.type} />
            <FieldRow label="emoji" value={preset.emoji} />
            <FieldRow label="summary" value={preset.summary} />
            <FieldRow label="repository" value={preset.repository} />
            <FieldRow label="version" value={preset.version} />
            <FieldRow label="service name" value={preset.serviceName} />
            <FieldRow label="port" value={String(preset.internalPort)} />
            <Group justify="space-between" gap="sm" wrap="nowrap" w="100%">
              <Text size="xs" c="dimmed" style={{ width: 90, flexShrink: 0 }}>compose</Text>
              <CopyControl text={preset.compose} onCopy={copy} />
            </Group>
            <Paper withBorder p="xs" style={{ maxHeight: 240, overflow: 'auto' }}>
              <pre style={{ margin: 0, fontSize: 11, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{preset.compose}</pre>
            </Paper>
            {Object.entries(preset.extraFiles).map(([file, content]) => (
              <Stack key={file} gap={4}>
                <Group justify="space-between" gap="sm" wrap="nowrap" w="100%">
                  <Text size="xs" c="dimmed">{file}</Text>
                  <CopyControl text={content} onCopy={copy} />
                </Group>
                <Paper withBorder p="xs" style={{ maxHeight: 160, overflow: 'auto' }}>
                  <pre style={{ margin: 0, fontSize: 11, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{content}</pre>
                </Paper>
              </Stack>
            ))}
          </Stack>
        </Paper>
      ))}
    </Stack>
  );
};
