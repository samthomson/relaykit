import { useEffect, useState } from 'react';
import { Badge, Button, Group, Paper, Stack, Text, TextInput } from '@mantine/core';
import { SimplePool } from 'nostr-tools/pool';
import { toast } from 'sonner';
import { RubixLoader, RubixLoaderColor } from '@samthomson/rubix-loader';
import { trpc } from '../trpc';
import { checkNostrExtension, getNostrPublicKey, releaseCoordinateTaken, signNostrEvent } from '../lib/nostr';
import {
  buildAppTemplate,
  buildReleaseTemplate,
  bumpPatch,
  PRESET_APP_ENTRYPOINT_VAR,
  type CatalogEntry,
  type PresetAppMeta,
  type PresetAppPayload,
  type PresetReleasePayload,
} from '../../../shared/preset-events';

/**
 * TEMP bootstrap worksheet for apps-as-events: the six bundled apps as nostr releases, one click
 * publishes all. Delete once they are in the catalog (same lifecycle as the preset migration page).
 */

const REGISTRY = 'ghcr.io/samthomson/relaykit-app';
const REPOSITORY = 'https://github.com/samthomson/relaykit';

/** Path-routed on the app's own port: /apps/<id> → this container, prefix stripped. No domain, no config.
 * Router names end in `_{{DEPLOY_SUFFIX}}` — the backend's update path recovers an install's suffix
 * from exactly that shape, so a new release's compose is applied on update. */
const pathRoutedCompose = (id: string, tag: string, port: number): string => {
  const r = `relaykit_app_${id.replace(/-/g, '_')}_{{DEPLOY_SUFFIX}}`;
  return `# Path-routed on the app's own port (one per app, from the block relaykit reserves — its own origin): /apps/${id} → this container (prefix stripped). No domain needed.
services:
  ${id}:
    image: ${REGISTRY}-${id}:${tag}
    restart: unless-stopped
    expose:
      - "${port}"
    networks:
      - dokploy-network
    labels:
      - traefik.enable=true
      - traefik.http.routers.${r}.rule=PathPrefix(\`/apps/${id}\`)
      - traefik.http.routers.${r}.priority=200
      - traefik.http.routers.${r}.entrypoints=${PRESET_APP_ENTRYPOINT_VAR}
      - traefik.http.routers.${r}.tls.certresolver=letsencrypt
      - traefik.http.middlewares.${r}_strip.stripprefix.prefixes=/apps/${id}
      - traefik.http.routers.${r}.middlewares=${r}_strip
      - traefik.http.services.${r}.loadbalancer.server.port=${port}

networks:
  dokploy-network:
    external: true
`;
};

type AppDefinition = {
  id: string;
  meta: PresetAppMeta & { emoji: string };
  app: PresetAppPayload;
  /** first version to try; bumps while the coordinate is taken */
  version: string;
  /** container port — display only */
  port: number;
  /** builds the release payload for an image tag; when the app already has a release in the
   * catalog, that payload is passed in so its real compose/config are kept (only the image moves). */
  payload: (tag: string, existing: PresetReleasePayload | null) => PresetReleasePayload;
};

const DEFINITIONS: AppDefinition[] = [
  {
    id: 'relay-explorer',
    meta: {
      name: 'relay explorer',
      summary: 'inspect live nostr relay events',
      description: 'Connects to any nostr relay and shows the event stream live — filter by kind, author or id, inspect raw JSON, decrypt your own DMs.',
      emoji: '📡',
      type: 'relay',
      repository: REPOSITORY,
      isApp: true,
    },
    app: { contextKeys: ['relay', 'relays', 'npub', 'standalone', 'session'], grants: ['decrypt'] },
    version: '1.0.0',
    port: 80,
    payload: (tag) => ({ notes: 'first release as a relaykit app', files: { 'docker-compose.yml': pathRoutedCompose('relay-explorer', tag, 80) }, config: [], internalPort: 80, serviceName: 'relay-explorer' }),
  },
  {
    id: 'blossom-explorer',
    meta: {
      name: 'blossom explorer',
      summary: 'browse and verify blossom blobs',
      description: 'Every file on the blossom servers you run here, plus verification of any blob by hash or link — preview, upload, delete.',
      emoji: '🌸',
      type: 'blossom',
      repository: REPOSITORY,
      isApp: true,
    },
    app: { contextKeys: ['server', 'serviceId', 'standalone', 'session'], grants: ['session', 'identity', 'bud11'] },
    version: '1.0.0',
    port: 80,
    payload: (tag) => ({ notes: 'first release as a relaykit app', files: { 'docker-compose.yml': pathRoutedCompose('blossom-explorer', tag, 80) }, config: [], internalPort: 80, serviceName: 'blossom-explorer' }),
  },
  {
    id: 'nsite-explorer',
    meta: {
      name: 'nPanel',
      summary: 'inspect and debug nsite data',
      description: 'Walk a site\'s events as the nsite gateway sees them — manifests, paths, relays and owners.',
      emoji: '🧭',
      type: 'npanel',
      repository: REPOSITORY,
      isApp: true,
    },
    app: { contextKeys: ['gateway', 'pubkey', 'siteD', 'relays', 'owner', 'standalone', 'session'], grants: [] },
    version: '1.0.0',
    port: 80,
    payload: (tag) => ({ notes: 'first release as a relaykit app', files: { 'docker-compose.yml': pathRoutedCompose('nsite-explorer', tag, 80) }, config: [], internalPort: 80, serviceName: 'nsite-explorer' }),
  },
  {
    id: 'grasp-explorer',
    meta: {
      name: 'grasp explorer',
      summary: 'browse git repos hosted on a grasp server',
      description: 'List the repositories a grasp server serves and browse their refs and files.',
      emoji: '🪴',
      type: 'tools',
      repository: REPOSITORY,
      isApp: true,
    },
    app: { contextKeys: ['relay', 'server', 'standalone', 'session'], grants: [] },
    version: '1.0.0',
    port: 80,
    payload: (tag) => ({ notes: 'first release as a relaykit app', files: { 'docker-compose.yml': pathRoutedCompose('grasp-explorer', tag, 80) }, config: [], internalPort: 80, serviceName: 'grasp-explorer' }),
  },
  {
    id: 'hello-world',
    meta: {
      name: 'hello world',
      summary: 'scheduled nostr posting',
      description: 'Compose posts now, publish later — a scheduler with its own data volume. Log in with a secret key or a remote signer (bunker).',
      emoji: '👋',
      type: 'tools',
      repository: REPOSITORY,
      isApp: true,
    },
    app: { contextKeys: ['relays', 'npub', 'standalone', 'session'], grants: [] },
    version: '1.0.0',
    port: 3100,
    payload: (tag) => ({
      notes: 'first release as a relaykit app',
      files: {
        'docker-compose.yml': `# Path-routed on the app's own port (one per app, from the block relaykit reserves — its own origin): /apps/hello-world → this container (prefix stripped). No domain needed.
services:
  hello-world:
    image: ${REGISTRY}-hello-world:${tag}
    restart: unless-stopped
    volumes:
      - hello_world_{{DEPLOY_SUFFIX}}:/data
    expose:
      - "3100"
    networks:
      - dokploy-network
    labels:
      - traefik.enable=true
      - traefik.http.routers.relaykit_app_hello_world_{{DEPLOY_SUFFIX}}.rule=PathPrefix(\`/apps/hello-world\`)
      - traefik.http.routers.relaykit_app_hello_world_{{DEPLOY_SUFFIX}}.priority=200
      - traefik.http.routers.relaykit_app_hello_world_{{DEPLOY_SUFFIX}}.entrypoints=${PRESET_APP_ENTRYPOINT_VAR}
      - traefik.http.routers.relaykit_app_hello_world_{{DEPLOY_SUFFIX}}.tls.certresolver=letsencrypt
      - traefik.http.middlewares.relaykit_app_hello_world_{{DEPLOY_SUFFIX}}_strip.stripprefix.prefixes=/apps/hello-world
      - traefik.http.routers.relaykit_app_hello_world_{{DEPLOY_SUFFIX}}.middlewares=relaykit_app_hello_world_{{DEPLOY_SUFFIX}}_strip
      - traefik.http.services.relaykit_app_hello_world_{{DEPLOY_SUFFIX}}.loadbalancer.server.port=3100

volumes:
  hello_world_{{DEPLOY_SUFFIX}}:

networks:
  dokploy-network:
    external: true
`,
      },
      config: [],
      internalPort: 3100,
      serviceName: 'hello-world',
    }),
  },
  {
    // already published as a plain service (compose with the ntfy sidecar, volumes, two domains):
    // keep all of that, move the image to the app registry name and attach the app payload
    id: 'notif-hub',
    meta: {
      name: 'pulse',
      summary: 'push notifications for your nostr',
      description: 'A notification hub with rules, device registration and a self-hosted ntfy push channel.',
      emoji: '🔔',
      type: 'tools',
      repository: REPOSITORY,
      isApp: true,
    },
    app: { contextKeys: ['npub', 'relays', 'standalone', 'session'], grants: ['nip98'] },
    version: '1.1.0',
    port: 3200,
    payload: (tag, existing) => {
      if (!existing) throw new Error('notif-hub has no published release to carry over — publish its service preset first');
      const compose = existing.files['docker-compose.yml'];
      const moved = compose.replace(/^(\s*image:\s*)ghcr\.io\/samthomson\/relaykit-(?:app-)?notif-hub:[^\s]+/m, `$1${REGISTRY}-notif-hub:${tag}`);
      if (moved === compose) throw new Error('could not find the notif-hub image reference in its compose');
      return { ...existing, notes: 'now a relaykit app — installs from the apps page', files: { ...existing.files, 'docker-compose.yml': moved } };
    },
  },
];

type Status = 'idle' | 'publishing' | 'published' | 'error';

export const MigrateAppsPage = () => {
  const [imageTag, setImageTag] = useState('beta');
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [catalogRelays, setCatalogRelays] = useState<string[]>([]);
  const [versionsByAppId, setVersionsByAppId] = useState<Record<string, string[]> | null>(null);
  const [existingPayloads, setExistingPayloads] = useState<Record<string, PresetReleasePayload>>({});
  const [status, setStatus] = useState<Record<string, Status>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const [catalogResult, settings] = await Promise.all([
          trpc.presetCatalog.query({ refresh: true }),
          trpc.getCatalogSettings.query(),
        ]);
        if (!alive) return;
        setCatalog(catalogResult.presets);
        setCatalogRelays(settings.relays);
        const entries = catalogResult.presets.filter((p) => DEFINITIONS.some((d) => d.id === p.id));
        const payloads = await Promise.all(
          entries.map(async (p) => [p.id, (await trpc.presetReleaseContent.query({ eventId: p.source.eventId })).payload] as const),
        );
        if (!alive) return;
        setExistingPayloads(Object.fromEntries(payloads));
        if (await checkNostrExtension()) {
          const { versionsByAppId: versions } = await trpc.presetReleasesByAuthor.query({ pubkey: await getNostrPublicKey() });
          if (alive) setVersionsByAppId(versions);
        }
      } catch (e: unknown) {
        toast.error(e instanceof Error ? e.message : String(e));
      } finally {
        if (alive) setLoading(false);
      }
    };
    void load();
    return () => {
      alive = false;
    };
  }, []);

  const targetVersion = (def: AppDefinition): string => {
    const taken = new Set(versionsByAppId?.[def.id] ?? []);
    let v = def.version;
    while (taken.has(v)) v = bumpPatch(v);
    return v;
  };

  const isPublished = (def: AppDefinition) =>
    status[def.id] === 'published' || catalog.some((c) => c.id === def.id && !!c.app && c.source.version === targetVersion(def));

  const publish = async (def: AppDefinition): Promise<void> => {
    const version = targetVersion(def);
    setStatus((s) => ({ ...s, [def.id]: 'publishing' }));
    try {
      if (!(await checkNostrExtension())) throw new Error('a nostr extension (NIP-07) is required to publish');
      if (catalogRelays.length === 0) throw new Error('no catalog relays configured (see settings)');
      const pk = await getNostrPublicKey();
      if (await releaseCoordinateTaken(pk, def.id, version, catalogRelays)) throw new Error(`v${version} is already published`);

      const base = def.payload(imageTag.trim(), existingPayloads[def.id] ?? null);
      const payload: PresetReleasePayload = { ...base, app: def.app };
      const releaseTemplate = buildReleaseTemplate(def.id, version, payload);
      const release = await signNostrEvent({ kind: releaseTemplate.kind, created_at: Math.floor(Date.now() / 1000), tags: releaseTemplate.tags, content: releaseTemplate.content });
      const listingTemplate = buildAppTemplate(def.id, def.meta, release.id, catalogRelays[0]);
      const listing = await signNostrEvent({ kind: listingTemplate.kind, created_at: Math.floor(Date.now() / 1000), tags: listingTemplate.tags, content: listingTemplate.content });

      const pool = new SimplePool();
      let okRelease: string[] = [];
      let okListing: string[] = [];
      try {
        okRelease = await Promise.all(pool.publish(catalogRelays, release));
        okListing = await Promise.all(pool.publish(catalogRelays, listing));
      } finally {
        pool.close(catalogRelays);
      }
      const tookRelease = okRelease.filter(Boolean).length;
      const tookListing = okListing.filter(Boolean).length;
      // the catalog is listing-driven: without a listing nowhere one can install the app
      if (tookListing === 0) throw new Error(`no relay accepted the listing (release: ${tookRelease}/${catalogRelays.length})`);
      setStatus((s) => ({ ...s, [def.id]: 'published' }));
      setErrors((e) => ({ ...e, [def.id]: '' }));
      toast.success(`${def.id}@${version} published — release ${tookRelease}/${catalogRelays.length} relays, listing ${tookListing}/${catalogRelays.length}`);
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : String(e);
      setStatus((s) => ({ ...s, [def.id]: 'error' }));
      setErrors((prev) => ({ ...prev, [def.id]: message }));
      toast.error(`${def.id}: ${message}`);
    }
  };

  const publishAll = async () => {
    setBusy(true);
    for (const def of DEFINITIONS) {
      if (isPublished(def)) continue;
      await publish(def);
    }
    setBusy(false);
    try {
      setCatalog((await trpc.presetCatalog.query({ refresh: true })).presets);
    } catch (e: unknown) {
      toast.error(`catalog refresh failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  if (loading) {
    return (
      <Stack align="center" gap="sm" py="xl">
        <RubixLoader size={96} colors={[RubixLoaderColor.RelayKit]} speed={1.35} />
        <Text size="sm" c="dimmed">loading…</Text>
      </Stack>
    );
  }

  const publishedCount = DEFINITIONS.filter(isPublished).length;

  return (
    <Stack gap="lg" p="xl">
      <Stack gap={4}>
        <Text fw={600} size="lg">publish the bundled apps</Text>
        <Text size="sm" c="dimmed">
          signs one release + one listing per app with your extension and publishes them to your catalog relays.
          merge first so CI has built the images — the tag below must exist on ghcr ({REGISTRY}-&lt;app&gt;:&lt;tag&gt;).
        </Text>
      </Stack>

      <Group gap="sm" wrap="nowrap" align="flex-end">
        <TextInput
          size="sm"
          label="image tag"
          description="same tag for every app — the sha from the CI run, or beta"
          value={imageTag}
          onChange={(e) => setImageTag(e.currentTarget.value)}
          w={220}
        />
        <Button size="sm" color="relaykit" loading={busy} onClick={() => void publishAll()} disabled={versionsByAppId === null || publishedCount === DEFINITIONS.length}>
          publish all ({publishedCount}/{DEFINITIONS.length})
        </Button>
        {versionsByAppId === null && <Text size="xs" c="dimmed">no extension — version lookup unavailable</Text>}
      </Group>

      {DEFINITIONS.map((def) => {
        const done = isPublished(def);
        const state = status[def.id] ?? 'idle';
        const carried = def.id === 'notif-hub';
        return (
          <Paper key={def.id} withBorder p="md">
            <Stack gap="xs">
              <Group justify="space-between" wrap="nowrap">
                <Group gap="xs" wrap="nowrap">
                  <Text size="lg" style={{ lineHeight: 1 }}>{def.meta.emoji}</Text>
                  <Text ff="monospace" fw={700}>{def.id}</Text>
                  <Badge variant="light" color="relaykit" size="xs">v{targetVersion(def)}</Badge>
                  <Badge variant="light" color="gray" size="xs">{def.meta.type}</Badge>
                  {done && <Badge variant="light" color="green" size="xs">published</Badge>}
                  {state === 'error' && !done && <Badge variant="light" color="red" size="xs">error</Badge>}
                </Group>
                <Button size="xs" variant="light" color="relaykit" loading={state === 'publishing'} disabled={done || busy || versionsByAppId === null} onClick={() => void publish(def)}>
                  publish
                </Button>
              </Group>
              <Text size="sm" c="dimmed">{def.meta.summary}</Text>
              <Text size="xs" ff="monospace" c="dimmed">
                image {REGISTRY}-{def.id}:{imageTag.trim()} · port {def.port} · context: {def.app.contextKeys.join(', ')} · grants: {def.app.grants?.length ? def.app.grants.join(', ') : 'none'}
              </Text>
              {carried && <Text size="xs" c="dimmed">carries over the published service release (compose, config, domains) — only the image moves and the app payload is added</Text>}
              {errors[def.id] && <Text size="xs" c="red">{errors[def.id]}</Text>}
            </Stack>
          </Paper>
        );
      })}
    </Stack>
  );
};
