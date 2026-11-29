import { useMemo, useState } from 'react';
import { Badge, Button, Group, Paper, Stack, Text } from '@mantine/core';
import { SimplePool } from 'nostr-tools/pool';
import { toast } from 'sonner';
import {
  PRESET_APP_KIND,
  PRESET_RELEASE_KIND,
  bumpPatch,
  buildMigrationEvents,
  type BundledPresetMigration,
  type UnsignedNostrEvent,
} from '../../../shared/preset-events';
import { checkNostrExtension, signNostrEvent } from '../lib/nostr';
import { CopyControl } from './CopyControl';

const copy = (text: string) => {
  navigator.clipboard.writeText(text);
  toast.success('copied');
};


/** kind/tags/content with JSON content parsed — readable preview of exactly what gets signed. */
const displayEvent = (template: UnsignedNostrEvent) => {
  try {
    return { kind: template.kind, tags: template.tags, content: JSON.parse(template.content) };
  } catch {
    return { kind: template.kind, tags: template.tags, content: template.content };
  }
};

const EventJson = ({ title, template }: { title: string; template: UnsignedNostrEvent }) => {
  const json = useMemo(() => JSON.stringify(displayEvent(template), null, 2), [template]);
  return (
    <Stack gap={4}>
      <Group justify="space-between" gap="sm" wrap="nowrap" w="100%">
        <Text size="xs" c="dimmed">{title}</Text>
        <CopyControl text={json} onCopy={copy} />
      </Group>
      <Paper withBorder p="xs" style={{ maxHeight: 320, overflow: 'auto' }}>
        <pre style={{ margin: 0, fontSize: 11, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{json}</pre>
      </Paper>
    </Stack>
  );
};

/** One bundled preset → the pre-made app + release events, with a one-click NIP-07 publish. */
export const BundledPresetPublish = ({
  preset,
  catalogRelays,
  existingVersions,
  versionsError,
  onPublished,
}: {
  preset: BundledPresetMigration;
  catalogRelays: string[];
  /** Versions this key already published for the preset (null = still loading). */
  existingVersions: string[] | null;
  versionsError: boolean;
  onPublished: () => void;
}) => {
  const [publishing, setPublishing] = useState(false);
  const targetVersion = useMemo(() => {
    if (!existingVersions) return null;
    const taken = new Set(existingVersions);
    let v = preset.version;
    while (taken.has(v)) v = bumpPatch(v);
    return v;
  }, [existingVersions, preset.version]);
  const events = useMemo(() => (targetVersion ? buildMigrationEvents(preset, targetVersion) : null), [preset, targetVersion]);

  const publish = async () => {
    if (!events || !targetVersion) return;
    if (!(await checkNostrExtension())) {
      toast.error('a nostr extension (NIP-07) is required to publish');
      return;
    }
    const targets = catalogRelays;
    if (targets.length === 0) throw new Error('no catalog relays configured (see settings)');
    setPublishing(true);
    try {
      const release = await signNostrEvent({
        kind: events.release.kind,
        created_at: Math.floor(Date.now() / 1000),
        tags: events.release.tags,
        content: events.release.content,
      });
      const listingTemplate = events.buildListing(release.id);
      const listing = await signNostrEvent({
        kind: listingTemplate.kind,
        created_at: Math.floor(Date.now() / 1000),
        tags: listingTemplate.tags,
        content: listingTemplate.content,
      });
      const pool = new SimplePool();
      const okRelease = await pool.publish(targets, release);
      const okListing = await pool.publish(targets, listing);
      pool.close(targets);
      if (okRelease.length + okListing.length === 0) throw new Error('no relay accepted the events');
      toast.success(`published ${preset.id}@${targetVersion} — ${okRelease.length}/${targets.length} relays took the release, ${okListing.length}/${targets.length} the listing`);
      onPublished();
    } catch (e: unknown) {
      toast.error(`publish failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setPublishing(false);
    }
  };


  return (
    <Paper withBorder p="sm">
      <Stack gap="xs">
        <Group justify="space-between" wrap="nowrap">
          <Text fw={600} size="sm">pre-made nostr events</Text>
          <Group gap="xs" wrap="nowrap">
            {targetVersion && targetVersion !== preset.version && (
              <Badge variant="light" color="orange" size="xs">v{preset.version} exists → publishing v{targetVersion}</Badge>
            )}
            <Button
              color="relaykit"
              size="xs"
              style={{ height: 30 }}
              disabled={!targetVersion}
              loading={publishing}
              onClick={() => void publish()}
            >
              {targetVersion ? `publish v${targetVersion}` : 'publish…'}
            </Button>
          </Group>
        </Group>
        {!events && (
          <Text size="xs" c="dimmed">{versionsError ? 'couldn\u2019t load published versions — reload the page' : 'checking published versions…'}</Text>
        )}
        <Text size="xs" c="dimmed">
          unsigned preview — signing adds id/pubkey/created_at/sig, and the listing gains the release's e pointer.
        </Text>
        {events && <EventJson title={`release · kind ${PRESET_RELEASE_KIND}`} template={events.release} />}
        {events && <EventJson title={`listing · kind ${PRESET_APP_KIND}`} template={events.buildListing(null)} />}
      </Stack>
    </Paper>
  );
};
