import { useEffect, useMemo, useState } from 'react';
import { Badge, Box, Button, Card, Group, Modal, SimpleGrid, Stack, Text } from '@mantine/core';
import { RubixLoader, RubixLoaderColor } from '@samthomson/rubix-loader';
import { toast } from 'sonner';
import { trpc } from '../trpc';
import { EmbeddedAppModal } from '../embedded/EmbeddedAppModal';
import { appDevOrigin, appsOrigin, parseGrants, type LaunchableApp } from '../embedded/registry';
import { useRefreshServices } from '../contexts/RefreshServicesContext';
import { useAuth } from '../contexts/AuthContext';
import { Link } from 'react-router-dom';
import { isRelayType } from '../../../shared/serviceType';
import { type EmbeddedAppGrant } from '../../../shared/embeddedBridge';
import { isMajorBump, presetUpdateLabel, type CatalogEntry, type PresetUpdatesByComposeId } from '../../../shared/preset-events';
import { ComposeDiff } from '../components/ComposeDiff';
import { DeployModal, renderIcon, toPickerPreset } from './ServicesPage';

const shortNpub = (npub: string): string => `${npub.slice(0, 10)}…${npub.slice(-4)}`;

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The catalog is per (publisher, app id): two publishers may list the same id. */
const catalogKey = (publisherNpub: string | undefined, id: string): string => `${publisherNpub ?? ''}:${id}`;

type InstalledApp = {
  composeId: string;
  /** where the installed app is served — null when its routing can't be resolved (missing port/domain) */
  origin: string | null;
  basePath: string;
  version: string | null;
  contextKeys: string[];
  grants: EmbeddedAppGrant[];
};

/** The service-row fields the apps page reads (listServices rows; app composes are hidden from the services page). */
type ServiceRow = {
  composeId: string;
  presetId?: string;
  type?: string | null;
  isApp?: boolean;
  appPort?: number | null;
  contextKeys?: string[] | null;
  grants?: string[] | null;
  domains?: { host: string }[];
  presetSource?: { version: string | null; publisherNpub?: string } | null;
};

export const AppsPage = () => {
  const { services, triggerRefresh, refreshTrigger } = useRefreshServices();
  const { npub } = useAuth();
  const [apps, setApps] = useState<CatalogEntry[]>([]);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [instanceHost, setInstanceHost] = useState<string | null>(null);
  const [environments, setEnvironments] = useState<{ environmentId: string; label: string }[]>([]);
  const [launch, setLaunch] = useState<{ app: LaunchableApp } | null>(null);
  const [installing, setInstalling] = useState<CatalogEntry | null>(null);
  const [installConfig, setInstallConfig] = useState<Record<string, string>>({});
  const [installingBusy, setInstallingBusy] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  const [updates, setUpdates] = useState<PresetUpdatesByComposeId>({});
  const [updating, setUpdating] = useState<{ appId: string; composeId: string } | null>(null);
  const [updateDiff, setUpdateDiff] = useState<{ current: string; next: string; newVersion: string; notes: string } | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [uninstalling, setUninstalling] = useState<{ label: string; composeId: string } | null>(null);
  const [uninstallBusy, setUninstallBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      const [catalog, projects] = await Promise.all([
        trpc.presetCatalog.query().catch((e: unknown) => {
          if (alive) setCatalogError(errorMessage(e));
          return null;
        }),
        trpc.listProjects.query().catch((e: unknown) => {
          if (alive) setLoadError(errorMessage(e));
          return null;
        }),
      ]);
      if (!alive) return;
      if (catalog) {
        setCatalogError(null);
        setApps(catalog.presets.filter((p) => p.app));
        setInstanceHost(catalog.instanceHost);
      }
      if (projects) {
        setLoadError(null);
        setEnvironments(
          projects.flatMap((p) =>
            ((p.environments ?? []) as { environmentId: string; name: string }[]).map((e) => ({ environmentId: e.environmentId, label: `${p.name ?? ''} → ${e.name}` })),
          ),
        );
      }
      setLoaded(true);
    };
    void load();
    return () => {
      alive = false;
    };
  }, [refreshTrigger]);

  const rows = (Array.isArray(services) ? services : []) as ServiceRow[];

  const installedByKey = useMemo(() => {
    const map = new Map<string, InstalledApp>();
    for (const service of rows) {
      if (!service?.isApp || !service?.presetId) continue;
      map.set(catalogKey(service.presetSource?.publisherNpub, service.presetId), {
        composeId: service.composeId,
        // domain-registered app (notif-hub) → its origin; path-routed app → its own port at /apps/<id>
        ...(service.domains?.[0]?.host
          ? { origin: `https://${service.domains[0].host}`, basePath: '' }
          : { origin: service.appPort ? appsOrigin(service.appPort) : null, basePath: `/apps/${service.presetId}` }),
        version: service.presetSource?.version ?? null,
        contextKeys: service.contextKeys ?? [],
        grants: parseGrants(service.grants),
      });
    }
    return map;
  }, [services]);

  // Update detection rides the same event-id check as services (catches republished same-version
  // releases and rollbacks), run once per services load.
  useEffect(() => {
    const composeIds = [...installedByKey.values()].map((app) => app.composeId);
    if (composeIds.length === 0) return;
    let alive = true;
    const load = async () => {
      try {
        const result = await trpc.checkPresetUpdates.query({ composeIds });
        if (alive) setUpdates(result);
      } catch (e: unknown) {
        if (alive) toast.error(`could not check for app updates: ${errorMessage(e)}`);
      }
    };
    void load();
    return () => {
      alive = false;
    };
  }, [installedByKey]);

  const knownRelays = useMemo(
    () =>
      Array.from(
        new Set(
          rows
            .filter((service) => isRelayType(service?.type) && service?.domains?.[0]?.host)
            .map((service) => `wss://${service.domains?.[0]?.host ?? ''}`).filter((url) => url !== 'wss://'),
        ),
      ),
    [services],
  );

  const openApp = (entry: CatalogEntry) => {
    const installed = installedByKey.get(catalogKey(entry.publisherNpub, entry.id));
    // dev: a locally running vite server (yarn dev) stands in for a deployed app
    if (!installed?.origin && !appDevOrigin(entry.id)) return;
    setLaunch({
      app: {
        id: entry.id,
        label: entry.label,
        serviceType: entry.type ?? null,
        // an installed app runs the code of its installed release, so its own grants apply —
        // the catalog's latest only stands in for the dev-server launch
        ...(installed
          ? { contextKeys: installed.contextKeys, grants: installed.grants, origin: installed.origin ?? undefined, basePath: installed.basePath }
          : { contextKeys: entry.app?.contextKeys ?? [], grants: parseGrants(entry.app?.grants) }),
      },
    });
  };

  const startInstall = (entry: CatalogEntry) => {
    setInstallError(null);
    setInstallingBusy(false);
    setInstallConfig(
      Object.fromEntries(
        (entry.requiredConfig ?? [])
          .filter((f) => f.default !== undefined && f.default !== null && String(f.default).length > 0)
          .map((f) => [f.id, String(f.default)]),
      ),
    );
    setInstalling(entry);
  };

  const handleInstall = async (payload: { environmentId: string; config: Record<string, string> }) => {
    if (!installing) return;
    setInstallingBusy(true);
    setInstallError(null);
    try {
      await trpc.deployService.mutate({
        source: installing.source,
        config: payload.config,
        environmentId: payload.environmentId || undefined,
      });
      toast.success('app deployment started!');
      setInstalling(null);
      triggerRefresh();
    } catch (error) {
      const message = errorMessage(error);
      setInstallError(message);
      toast.error(`deploy failed: ${message}`);
    } finally {
      setInstallingBusy(false);
    }
  };

  const handleUninstall = async () => {
    if (!uninstalling) return;
    setUninstallBusy(true);
    try {
      await trpc.deleteService.mutate({ composeId: uninstalling.composeId });
      toast.success(`${uninstalling.label} uninstalled`);
      setUninstalling(null);
      triggerRefresh();
    } catch (error) {
      toast.error(`failed to uninstall app: ${errorMessage(error)}`);
    } finally {
      setUninstallBusy(false);
    }
  };

  useEffect(() => {
    if (!updating) return;
    let alive = true;
    setUpdateDiff(null);
    setUpdateError(null);
    const load = async () => {
      try {
        const diff = await trpc.getPresetUpdateDiff.query({ composeId: updating.composeId });
        if (alive) setUpdateDiff(diff);
      } catch (e: unknown) {
        if (alive) setUpdateError(errorMessage(e));
      }
    };
    void load();
    return () => {
      alive = false;
    };
  }, [updating]);

  const handleUpdate = async () => {
    if (!updating) return;
    setUpdateBusy(true);
    try {
      await trpc.updatePreset.mutate({ composeId: updating.composeId });
      toast.success('app updated');
      setUpdating(null);
      triggerRefresh();
    } catch (error) {
      toast.error(`failed to update app: ${errorMessage(error)}`);
    } finally {
      setUpdateBusy(false);
    }
  };

  const relayOptionsParam = knownRelays.length > 0 ? knownRelays.join(',') : undefined;
  const updatingInstall = updating ? [...installedByKey.values()].find((app) => app.composeId === updating.composeId) ?? null : null;
  const updateIsMajor = !!updatingInstall?.version && !!updateDiff && isMajorBump(updatingInstall.version, updateDiff.newVersion);

  return (
    <Stack gap="xl" p="xl">
      {launch && (
        <EmbeddedAppModal
          app={launch.app}
          context={{
            standalone: '1',
            session: String(Date.now()),
            relays: relayOptionsParam,
            npub: npub ?? undefined,
            owner: npub ?? undefined,
          }}
          onClose={() => setLaunch(null)}
        />
      )}

      {installing && (
        <DeployModal
          preset={toPickerPreset(installing)}
          initialConfig={installConfig}
          loading={installingBusy}
          deployResult={installError ? { error: installError } : null}
          onSubmit={handleInstall}
          onClose={() => setInstalling(null)}
          environments={environments}
          initialEnvironmentId=""
          ownerPubkeyHex={npub}
          instanceHost={instanceHost}
        />
      )}

      <Modal opened={!!updating} onClose={() => setUpdating(null)} title={<Text ff="monospace" fw={700}>{updating?.appId}</Text>} size="xl">
        <Stack gap="md">
          {updateError && <Text size="sm" c="red">{updateError}</Text>}
          {!updateDiff && !updateError && (
            <Group gap="xs">
              <RubixLoader size={16} colors={[RubixLoaderColor.RelayKit]} />
              <Text size="sm" c="dimmed">loading diff…</Text>
            </Group>
          )}
          {updateDiff && (
            <>
              <Badge variant="light" color="orange" size="sm" w="fit-content">
                {presetUpdateLabel(updatingInstall?.version ?? null, updateDiff.newVersion)}
              </Badge>
              <Text size="xs" c="dimmed">{updateDiff.notes}</Text>
              <ComposeDiff current={updateDiff.current} next={updateDiff.next} leftLabel="running" rightLabel={`v${updateDiff.newVersion}`} />
              <Group justify="flex-end">
                <Button variant="light" color="relaykit" loading={updateBusy} disabled={updateIsMajor} onClick={() => void handleUpdate()}>
                  apply update
                </Button>
              </Group>
              {updateIsMajor && <Text size="xs" c="dimmed">a major version can't be applied in place — uninstall the app and install the new release.</Text>}
            </>
          )}
        </Stack>
      </Modal>

      <Modal opened={!!uninstalling} onClose={() => setUninstalling(null)} title={<Text ff="monospace" fw={700}>uninstall {uninstalling?.label}</Text>} size="sm">
        <Stack gap="md">
          <Text size="sm">this removes the app and its data from this relaykit.</Text>
          <Group justify="flex-end">
            <Button size="sm" variant="subtle" color="gray" onClick={() => setUninstalling(null)}>cancel</Button>
            <Button size="sm" color="red" loading={uninstallBusy} onClick={() => void handleUninstall()}>uninstall</Button>
          </Group>
        </Stack>
      </Modal>

      {catalogError && (
        <Text size="sm" c="red">catalog unavailable: {catalogError}</Text>
      )}
      {loadError && (
        <Text size="sm" c="red">could not load projects: {loadError}</Text>
      )}
      {loaded && apps.length === 0 && !catalogError && (
        <Text size="sm" c="dimmed">no apps in the catalog yet.</Text>
      )}

      <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md" verticalSpacing="md">
        {apps.map((entry) => {
          const installed = installedByKey.get(catalogKey(entry.publisherNpub, entry.id));
          const update = installed ? updates[installed.composeId] : null;
          const hasUpdate = !!update?.hasUpdate;
          const openable = !!installed?.origin || !!appDevOrigin(entry.id);
          return (
            <Card key={catalogKey(entry.publisherNpub, entry.id)} withBorder p="md">
              <Stack gap="md">
                <Group gap="xs" wrap="nowrap" align="flex-start">
                  <Box style={{ lineHeight: 1 }}>{renderIcon(entry.icon, 26)}</Box>
                  <Stack gap={2} style={{ minWidth: 0 }}>
                    <Text fw={600}>{entry.label}</Text>
                    <Text size="sm" c="dimmed">{entry.description}</Text>
                  </Stack>
                </Group>
                <Group gap="xs">
                  <Badge variant="light" color="relaykit" size="xs">v{entry.source.version}</Badge>
                  {installed && (
                    <Badge variant="light" color={hasUpdate ? 'orange' : 'green'} size="xs">
                      installed{installed.version ? ` v${installed.version}` : ''}
                    </Badge>
                  )}
                  {entry.publisherNpub && (
                    <Badge variant="light" color="gray" size="xs" title={entry.publisherNpub}>{shortNpub(entry.publisherNpub)}</Badge>
                  )}
                </Group>
                {(installed ? installed.grants : parseGrants(entry.app?.grants)).length > 0 && (
                  <Group gap={4}>
                    <Text size="xs" c="dimmed">can ask relaykit to:</Text>
                    {(installed ? installed.grants : parseGrants(entry.app?.grants)).map((grant) => (
                      <Badge key={grant} variant="outline" color="gray" size="xs">{grant}</Badge>
                    ))}
                  </Group>
                )}
                <Group justify="flex-start" gap="xs">
                  {installed ? (
                    <>
                      <Button variant="light" color="relaykit" disabled={!openable} onClick={() => openApp(entry)}>
                        open
                      </Button>
                      {hasUpdate && (
                        <Button size="sm" variant="outline" color="relaykit" onClick={() => setUpdating({ appId: entry.id, composeId: installed.composeId })}>
                          update
                        </Button>
                      )}
                      <Button size="sm" variant="subtle" color="gray" onClick={() => setUninstalling({ label: entry.label, composeId: installed.composeId })}>
                        uninstall
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button variant="light" color="relaykit" onClick={() => startInstall(entry)}>
                        install
                      </Button>
                      {appDevOrigin(entry.id) && (
                        <Button size="sm" variant="subtle" color="gray" onClick={() => openApp(entry)}>
                          open dev server
                        </Button>
                      )}
                    </>
                  )}
                </Group>
                {installed && !installed.origin && (
                  <Text size="xs" c="dimmed">installed, but its address can't be resolved — update or uninstall it.</Text>
                )}
              </Stack>
            </Card>
          );
        })}
        {!loaded && (
          <Group gap="xs">
            <RubixLoader size={16} colors={[RubixLoaderColor.RelayKit]} />
            <Text size="sm" c="dimmed">loading apps…</Text>
          </Group>
        )}
      </SimpleGrid>
      <Text size="xs" c="dimmed">
        temp:{' '}
        <Link to="/migrate-apps" style={{ color: 'var(--mantine-color-anchor)' }}>
          publish the bundled apps
        </Link>
      </Text>
    </Stack>
  );
};
