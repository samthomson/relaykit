import { useEffect, useState } from 'react';
import { Badge, Group, Paper, Stack, Text } from '@mantine/core';
import { RubixLoader, RubixLoaderColor } from '@samthomson/rubix-loader';
import { toast } from 'sonner';
import { trpc } from '../trpc';
import { CopyControl } from '../components/CopyControl';
import type { BundledPresetMigration, CatalogEntry } from '../../../shared/preset-events';

const copy = (text: string) => {
  navigator.clipboard.writeText(text);
  toast.success('copied');
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/** A bundled preset counts as migrated once a catalog entry plausibly matches it
 * (same repo url, or the nostr name/id contains the bundled label/id). */
const isMigrated = (bundled: BundledPresetMigration, catalog: CatalogEntry[]) =>
  catalog.some(
    (c) =>
      (!!bundled.repository && c.repo === bundled.repository) ||
      norm(c.label).includes(norm(bundled.name)) ||
      norm(c.id).includes(norm(bundled.id)),
  )

const FieldRow = ({ label, value }: { label: string; value: string | null }) => (
  <Group justify="space-between" gap="sm" wrap="nowrap" w="100%">
    <Text size="xs" c="dimmed" style={{ width: 90, flexShrink: 0 }}>{label}</Text>
    <Text size="sm" ff="monospace" style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{value ?? '—'}</Text>
    {value && <CopyControl text={value} onCopy={copy} />}
  </Group>
);
/** The copyable worksheet rows for one bundled preset. */
const PresetFields = ({ preset }: { preset: BundledPresetMigration }) => (
  <>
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
    {preset.requiredConfig.length > 0 && (
      <Stack gap={4} mt="xs">
        <Group justify="space-between" gap="sm" wrap="nowrap" w="100%">
          <Text size="xs" c="dimmed">config fields ({preset.requiredConfig.length}) — copy the json, paste into create's config section</Text>
          <CopyControl text={JSON.stringify(preset.requiredConfig)} onCopy={copy} />
        </Group>
        {preset.requiredConfig.map((field) => (
          <Text key={field.id} size="xs" ff="monospace" c="dimmed">
            {field.id} — {field.name} [{field.type ?? 'string'}]{field.required ? ' · required' : ''}{field.description ? ` · ${field.description}` : ''}
          </Text>
        ))}
      </Stack>
    )}
  </>
)

export const MigratePresetsPage = () => {
  const [presets, setPresets] = useState<BundledPresetMigration[] | null>(null);
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      try {
        const [bundled, catalogResult] = await Promise.all([
          trpc.bundledPresetMigration.query(),
          trpc.presetCatalog.query({ refresh: true }).catch(() => null),
        ]);
        setPresets(bundled);
        setCatalog(catalogResult?.presets ?? []);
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

  const migratedCount = presets.filter((p) => isMigrated(p, catalog)).length;

  return (
    <Stack gap="md" maw={960}>
      <Text size="sm" c="dimmed">
        temp worksheet: for each bundled preset below, copy its fields into the create page and publish —
        then delete the bundled copy from the picker by removing its dir from app/presets/.
      </Text>
      <Badge variant="light" color={migratedCount === presets.length ? 'green' : 'relaykit'} size="sm" w="fit-content">
        {migratedCount} / {presets.length} migrated
      </Badge>
      {presets.map((preset) => {
        const migrated = isMigrated(preset, catalog);
        return (
          <Paper key={preset.id} withBorder p="md" style={migrated ? { opacity: 0.55 } : undefined}>
            <Stack gap="xs">
              <Group justify="space-between" wrap="wrap">
                <Group gap="xs">
                  <Text fw={600} size="sm" style={migrated ? { textDecoration: 'line-through' } : undefined}>
                    {preset.emoji ? `${preset.emoji} ` : ''}{preset.name}
                  </Text>
                  <Text size="xs" c="dimmed">{preset.id}</Text>
                </Group>
                <Group gap="xs" wrap="nowrap">
                  {migrated && <Badge variant="light" color="green" size="sm">migrated</Badge>}
                  <Badge variant="light" color="relaykit" size="sm">v{preset.version}</Badge>
                </Group>
              </Group>
              <PresetFields preset={preset} />
            </Stack>
          </Paper>
        );
      })}
    </Stack>
  );
};
