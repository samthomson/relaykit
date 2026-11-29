import { useEffect, useState } from 'react';
import { Badge, Group, Paper, Stack, Tabs, Text } from '@mantine/core';
import { IconCheck } from '@tabler/icons-react';
import { RubixLoader, RubixLoaderColor } from '@samthomson/rubix-loader';
import { toast } from 'sonner';
import { trpc } from '../trpc';
import { checkNostrExtension, getNostrPublicKey } from '../lib/nostr';
import { CopyControl } from '../components/CopyControl';
import { BundledPresetPublish } from '../components/BundledPresetPublish';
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
    <FieldRow label="domain env" value={preset.domainConfigKey} />
    {preset.extraDomains.map((d) => (
      <FieldRow key={d.configKey} label="extra host" value={`${d.configKey} → ${d.serviceName}:${d.internalPort}`} />
    ))}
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

/** TEMP bootstrap worksheet: left tab per bundled preset (green = already published to nostr),
 * right side the copyable fields to paste into create. */
export const MigratePresetsPage = () => {
  const [presets, setPresets] = useState<BundledPresetMigration[] | null>(null);
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [catalogRelays, setCatalogRelays] = useState<string[]>([]);
  const [publishedIds, setPublishedIds] = useState<string[]>([]);
  const [versionsByAppId, setVersionsByAppId] = useState<Record<string, string[]> | null>(null);
  const [versionsError, setVersionsError] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** One pubkey read + one query for ALL published versions — panels derive their free version from this. */
  const loadVersions = async () => {
    if (!(await checkNostrExtension())) {
      setVersionsError(true);
      return;
    }
    try {
      const pk = await getNostrPublicKey();
      const { versionsByAppId: versions } = await trpc.presetReleasesByAuthor.query({ pubkey: pk });
      setVersionsByAppId(versions);
      setVersionsError(false);
    } catch {
      setVersionsError(true);
    }
  };

  useEffect(() => {
    const load = async () => {
      try {
        const [bundled, catalogResult, settings] = await Promise.all([
          trpc.bundledPresetMigration.query(),
          trpc.presetCatalog.query({ refresh: true }).catch(() => null),
          trpc.getCatalogSettings.query().catch(() => null),
        ]);
        setPresets(bundled);
        setCatalog(catalogResult?.presets ?? []);
        setCatalogRelays(settings ? [...new Set([...settings.defaultRelays, ...settings.localRelays])] : []);
        setError(null);
      } catch (e: unknown) {
        setError(e instanceof Error ? e.message : String(e));
      }
    };
    void load();
    void loadVersions();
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

  const migratedCount = presets.filter((p) => isMigrated(p, catalog) || publishedIds.includes(p.id)).length;

  const handlePublished = async (id: string) => {
    setPublishedIds((prev) => [...prev, id]);
    try {
      const refreshed = await trpc.presetCatalog.query({ refresh: true });
      setCatalog(refreshed.presets);
    } catch (e: unknown) {
      toast.error(`catalog refresh failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    // re-pick free versions so a second click publishes the next one up
    await loadVersions();
  };

  return (
    <Stack gap="md">
      <Group gap="sm" wrap="wrap">
        <Badge variant="light" color={migratedCount === presets.length ? 'green' : 'relaykit'} size="sm">
          {migratedCount} / {presets.length} migrated
        </Badge>
        <Text size="sm" c="dimmed">
          temp worksheet: publish a preset straight from its pre-made events (or copy fields into create) — green means it's on nostr already.
          once all are green, delete the bundled dirs from app/presets/.
        </Text>
      </Group>
      <Tabs defaultValue={presets[0]?.id} orientation="vertical" placement="left" style={{ alignItems: 'flex-start' }}>
        <Tabs.List style={{ borderRight: '1px solid var(--mantine-color-dark-4)', minWidth: 170 }}>
          <Stack gap={2} w="100%">
            {presets.map((preset) => {
              const migrated = isMigrated(preset, catalog) || publishedIds.includes(preset.id);
              return (
                <Tabs.Tab
                  key={preset.id}
                  value={preset.id}
                  color={migrated ? 'green' : 'relaykit'}
                  style={{ justifyContent: 'flex-start', width: '100%' }}
                  leftSection={
                    migrated ? (
                      <Paper bg="green" p={1} style={{ display: 'inline-flex' }}>
                        <IconCheck size={10} color="white" strokeWidth={3.5} />
                      </Paper>
                    ) : (
                      <Paper bg="var(--mantine-color-gray-6)" p={1} style={{ display: 'inline-flex', minWidth: 12, minHeight: 12 }} />
                    )
                  }
                >
                  <Text
                    size="sm"
                    c={migrated ? 'green' : undefined}
                    fw={migrated ? 700 : 500}
                    style={migrated ? { textDecoration: 'line-through' } : undefined}
                    ta="left"
                  >
                    {preset.name}
                  </Text>
                </Tabs.Tab>
              );
            })}
          </Stack>
        </Tabs.List>
        {presets.map((preset) => {
          const migrated = isMigrated(preset, catalog) || publishedIds.includes(preset.id);
          return (
            <Tabs.Panel key={preset.id} value={preset.id} w="100%" style={{ minWidth: 0, flex: 1 }}>
              <Paper withBorder p="md" style={migrated ? { borderColor: 'var(--mantine-color-green-6)', background: 'rgba(37, 170, 96, 0.06)' } : undefined}>
                <Stack gap="xs">
                  <Group justify="space-between" wrap="wrap">
                    <Group gap="xs">
                      <Text fw={600} size="sm">{preset.emoji ? `${preset.emoji} ` : ''}{preset.name}</Text>
                      <Text size="xs" c="dimmed">{preset.id}</Text>
                    </Group>
                    <Group gap="xs" wrap="nowrap">
                      {migrated && <Badge variant="filled" color="green" size="sm">migrated ✓</Badge>}
                      <Badge variant="light" color="relaykit" size="sm">v{preset.version}</Badge>
                    </Group>
                  </Group>
                  <PresetFields preset={preset} />
                  <BundledPresetPublish
                    preset={preset}
                    catalogRelays={catalogRelays}
                    existingVersions={versionsByAppId === null ? null : versionsByAppId[preset.id] ?? []}
                    versionsError={versionsError}
                    onPublished={() => void handlePublished(preset.id)}
                  />
                </Stack>
              </Paper>
            </Tabs.Panel>
          );
        })}
      </Tabs>
    </Stack>
  );
};
