import { useEffect, useState, type ReactNode } from 'react';
import { Badge, Group, Modal, Stack, Text } from '@mantine/core';
import { toast } from 'sonner';
import { trpc } from '../trpc';
import { appAddress, type LaunchableApp } from '../embedded/registry';
import type { CatalogEntry } from '../../../shared/preset-events';

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <Group align="flex-start" gap="lg" wrap="nowrap">
    <Text size="sm" fw={500} c="dimmed" w={124} style={{ flexShrink: 0 }}>
      {label}
    </Text>
    <Stack gap={6} style={{ flex: 1, minWidth: 0 }}>
      {children}
    </Stack>
  </Group>
);

/** About one app: its installed release, where it lives, what it may ask of relaykit, and its listing text. */
export const AppDetailsModal = ({ app, opened, onClose }: { app: LaunchableApp; opened: boolean; onClose: () => void }) => {
  const [listing, setListing] = useState<CatalogEntry | null>(null);

  useEffect(() => {
    // an install with no release (a draft test deploy) has no version and no listing to show
    if (!opened || app.version === null) {
      setListing(null);
      return;
    }
    let alive = true;
    const load = async () => {
      try {
        const catalog = await trpc.presetCatalog.query();
        if (alive) setListing(catalog.presets.find((p) => p.app && p.id === app.id && (!app.publisherNpub || p.publisherNpub === app.publisherNpub)) ?? null);
      } catch (e: unknown) {
        toast.error(`could not load the app's listing: ${e instanceof Error ? e.message : String(e)}`);
      }
    };
    void load();
    return () => {
      alive = false;
    };
  }, [opened, app.id, app.publisherNpub, app.version]);

  return (
    <Modal opened={opened} onClose={onClose} title={<Text ff="monospace" fw={700}>{app.id}</Text>} size="md" centered>
      <Stack gap="md">
        <Row label="version">
          {app.version ? (
            <Text size="sm" ff="monospace">v{app.version}</Text>
          ) : (
            <Text size="sm" c="dimmed">{app.version === null ? 'none — installed from a draft, not from a release' : 'not installed — this is the dev server'}</Text>
          )}
        </Row>
        <Row label="address">
          <Text size="sm" ff="monospace" style={{ wordBreak: 'break-all' }}>{appAddress(app)}</Text>
        </Row>
        {listing?.description && (
          <Row label="about">
            <Text size="sm">{listing.description}</Text>
          </Row>
        )}
        {app.publisherNpub && (
          <Row label="publisher">
            <Text size="sm" ff="monospace" style={{ wordBreak: 'break-all' }}>{app.publisherNpub}</Text>
          </Row>
        )}
        <Row label="can ask relaykit to">
          {app.grants.length > 0 ? (
            <Group gap={4}>
              {app.grants.map((grant) => (
                <Badge key={grant} variant="outline" color="gray" size="xs">{grant}</Badge>
              ))}
            </Group>
          ) : (
            <Text size="sm" c="dimmed">nothing</Text>
          )}
        </Row>
        <Row label="reads from relaykit">
          <Group gap={4}>
            {app.contextKeys.map((key) => (
              <Badge key={key} variant="outline" color="gray" size="xs">{key}</Badge>
            ))}
          </Group>
        </Row>
      </Stack>
    </Modal>
  );
};
