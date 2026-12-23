import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Badge, Box, Button, Card, Code, Group, Modal, SimpleGrid, Stack, Text } from '@mantine/core';
import { RubixLoader, RubixLoaderColor } from '@samthomson/rubix-loader';
import { toast } from 'sonner';
import { trpc } from '../trpc';
import { EmbeddedAppModal } from '../embedded/EmbeddedAppModal';
import { appDevOrigin, appsOrigin, parseGrants, type LaunchableApp } from '../embedded/registry';
import { useRefreshServices } from '../contexts/RefreshServicesContext';
import { useAuth } from '../contexts/AuthContext';

import { isRelayType } from '../../../shared/serviceType';
import { type EmbeddedAppGrant } from '../../../shared/embeddedBridge';
import { isMajorBump, presetUpdateLabel, type CatalogEntry, type PresetUpdatesByComposeId } from '../../../shared/preset-events';
import { appDeploymentState, type AppDeploymentState, type DeploymentStatus } from '../../../shared/deployment';
import { ComposeDiff } from '../components/ComposeDiff';
import { DeployModal, renderIcon, toPickerPreset } from './ServicesPage';

const shortNpub = (npub: string): string => `${npub.slice(0, 10)}…${npub.slice(-4)}`;

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const ICON_LINE = { lineHeight: 1 };
const SHRINKABLE = { minWidth: 0 };
const LOG_STYLE = { overflow: 'auto', fontSize: 11 };

/** An app card's icon, name and the line under the name: its state badges, or its summary. */
const AppCardHeader = ({ icon, label, children }: { icon: string | undefined; label: string; children: ReactNode }) => (
  <Group gap="xs" wrap="nowrap" align="flex-start">
    <Box style={ICON_LINE}>{renderIcon(icon, 26)}</Box>
    <Stack gap={4} style={SHRINKABLE}>
      <Text fw={600}>{label}</Text>
      {children}
    </Stack>
  </Group>
);

/** The catalog is per (publisher, app id): two publishers may list the same id. */
const catalogKey = (publisherNpub: string | undefined, id: string): string => `${publisherNpub ?? ''}:${id}`;

type InstalledApp = {
  composeId: string;
  /** the app's id and label as installed: its card shows them without a catalog entry too */
  id: string;
  label: string;
  /** taxonomy of the service the app is for — drives the loader cube colour */
  type?: string | null;
  /** the publisher of the release it was installed from; absent for a draft test deploy */
  publisherNpub?: string;
  /** where the installed app is served — null when its routing can't be resolved (missing port/domain) */
  origin: string | null;
  basePath: string;
  version: string | null;
  contextKeys: string[];
  grants: EmbeddedAppGrant[];
  /** installing: a deployment is queued or under way; failed: it gave up (see error); then by its containers */
  state: AppDeploymentState;
  error: string | null;
};

/** An installed app's card: with its catalog entry, or without one. */
type InstalledCard = { key: string; entry: CatalogEntry | null; installed: InstalledApp };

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
  serviceType?: string;
  /** the containers' state once deployed (running | stopped) */
  status?: string | null;
  deploymentStatus?: DeploymentStatus;
  deploymentError?: string | null;
};

/** An installed app as its card shows it. `queued`: a retry or update relaykit requested that dokploy has not started. */
const installedAppOf = (service: ServiceRow, queued: boolean): InstalledApp => ({
  composeId: service.composeId,
  id: service.presetId ?? '',
  label: service.serviceType ?? service.presetId ?? '',
  type: service.type ?? null,
  publisherNpub: service.presetSource?.publisherNpub,
  // domain-registered app (notif-hub) → its origin; path-routed app → its own port at /apps/<id>
  ...(service.domains?.[0]?.host
    ? { origin: `https://${service.domains[0].host}`, basePath: '' }
    : { origin: service.appPort ? appsOrigin(service.appPort) : null, basePath: `/apps/${service.presetId ?? ''}` }),
  version: service.presetSource?.version ?? null,
  contextKeys: service.contextKeys ?? [],
  grants: parseGrants(service.grants),
  state: appDeploymentState(service.deploymentStatus, service.status, queued),
  error: service.deploymentError ?? null,
});

export const AppsPage = () => {
  const { services, servicesLoading, servicesError, triggerRefresh } = useRefreshServices();
  const { npub } = useAuth();
  const [apps, setApps] = useState<CatalogEntry[]>([]);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [instanceHost, setInstanceHost] = useState<string | null>(null);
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
  /** catalog keys with a deploy just requested, until the services list reports the compose */
  const [pending, setPending] = useState<Record<string, true>>({});
  /** what a finishing deployment was asked as, for its toast: an install unless it was an update */
  const requestedAs = useRef(new Map<string, 'install' | 'update'>());
  const seenStates = useRef(new Map<string, InstalledApp['state']>());
  /** retries and updates relaykit requested that dokploy has not started: composeId → the deployment row that preceded the request */
  const [awaiting, setAwaiting] = useState<Record<string, string | null>>({});

  const dropPending = (key: string) => setPending((current) => Object.fromEntries(Object.entries(current).filter(([k]) => k !== key)));

  // on page load, straight from the relays: a freshly published app must show up, not after the catalog cache expires
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const catalog = await trpc.presetCatalog.query({ refresh: true }).catch((e: unknown) => {
        if (alive) setCatalogError(errorMessage(e));
        return null;
      });
      if (!alive) return;
      if (catalog) {
        setCatalogError(null);
        setApps(catalog.presets.filter((p) => p.app));
        setInstanceHost(catalog.instanceHost);
      }
      setLoaded(true);
    };
    void load();
    return () => {
      alive = false;
    };
  }, []);

  const rows = (Array.isArray(services) ? services : []) as ServiceRow[];

  const installedByKey = useMemo(() => {
    const map = new Map<string, InstalledApp>();
    for (const service of rows) {
      if (!service?.isApp || !service?.presetId) continue;
      map.set(catalogKey(service.presetSource?.publisherNpub, service.presetId), installedAppOf(service, service.composeId in awaiting));
    }
    return map;
  }, [services, awaiting]);

  // installed without a listing, one card per install: a draft from /create's "deploy & test here", an app
  // whose listing is gone, or an install from before app releases. Told apart only once the catalog loaded,
  // and not when it didn't
  const uncataloged: InstalledCard[] = useMemo(() => {
    if (!loaded || catalogError) return [];
    return rows.flatMap((service) => {
      if (!service?.isApp || !service?.presetId) return [];
      const key = catalogKey(service.presetSource?.publisherNpub, service.presetId);
      return apps.some((entry) => catalogKey(entry.publisherNpub, entry.id) === key) ? [] : [{ key: service.composeId, entry: null, installed: installedAppOf(service, service.composeId in awaiting) }];
    });
  }, [rows, apps, loaded, catalogError, awaiting]);

  const installedAll = useMemo(() => [...installedByKey.values(), ...uncataloged.map((card) => card.installed)], [installedByKey, uncataloged]);
  const anyInstalling = installedAll.some((app) => app.state === 'installing');

  // a deploy in progress is the one thing worth polling for: three seconds after each answer, the next
  // one — the services list, and for a retry or update dokploy has queued, its deployments — until none
  // is. Chained rather than at a fixed interval: a list still loading is never overtaken and discarded.
  useEffect(() => {
    if (!anyInstalling || servicesLoading) return;
    let alive = true;
    const load = async () => {
      if (Object.keys(awaiting).length > 0) {
        try {
          // dokploy writes a deployment's row when it starts it: a row other than the one before the request means it has
          const latest = await trpc.deploymentStates.query({ composeIds: Object.keys(awaiting) });
          if (alive) setAwaiting((current) => Object.fromEntries(Object.entries(current).filter(([composeId, before]) => latest[composeId] === before)));
        } catch (e: unknown) {
          if (!alive) return;
          // the compose's status alone tells the rest: stop asking, once
          setAwaiting({});
          toast.error(`could not tell whether the deploy has started: ${errorMessage(e)}`);
        }
      }
      triggerRefresh();
    };
    const id = window.setTimeout(() => void load(), 3000);
    return () => {
      alive = false;
      window.clearTimeout(id);
    };
  }, [anyInstalling, awaiting, servicesLoading, services, triggerRefresh]);

  // a deploy that just finished (or gave up) says so, once; a requested one is settled once its compose is listed
  useEffect(() => {
    for (const app of installedAll) {
      const before = seenStates.current.get(app.composeId);
      seenStates.current.set(app.composeId, app.state);
      if (before !== 'installing' || app.state === 'installing') continue;
      const action = requestedAs.current.get(app.composeId) ?? 'install';
      if (app.state === 'failed') toast.error(`${app.label} ${action} failed`, { description: app.error ?? undefined });
      else toast.success(`${app.label} ${action === 'update' ? 'updated' : 'installed'}`);
    }
    setPending((current) => {
      const next = Object.fromEntries(Object.entries(current).filter(([key]) => !installedByKey.has(key)));
      return Object.keys(next).length === Object.keys(current).length ? current : next;
    });
    // a requested deploy whose app is gone is nobody's to wait for
    const composeIds = new Set(installedAll.map((app) => app.composeId));
    setAwaiting((current) => {
      const next = Object.fromEntries(Object.entries(current).filter(([composeId]) => composeIds.has(composeId)));
      return Object.keys(next).length === Object.keys(current).length ? current : next;
    });
  }, [installedAll, installedByKey]);

  // Update detection rides the same event-id check as services (catches republished same-version
  // releases and rollbacks), run once per services load.
  useEffect(() => {
    const composeIds = [...installedByKey.values()].map((app) => app.composeId);
    // while something is installing the list changes every few seconds: check once it settles
    if (composeIds.length === 0 || anyInstalling) return;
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
  }, [installedByKey, anyInstalling]);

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

  /** an installed app runs the code of its installed release, so its own grants and context apply */
  const openInstalled = (app: InstalledApp, label: string) => {
    // only once its deployment finished; until then a dev server is all that stands in for it
    if (app.state !== 'running' || !app.origin) return;
    setLaunch({
      app: {
        id: app.id,
        label,
        serviceType: app.type ?? null,
        contextKeys: app.contextKeys,
        grants: app.grants,
        origin: app.origin,
        basePath: app.basePath,
        version: app.version,
        publisherNpub: app.publisherNpub,
      },
    });
  };

  /** the local source of a repo app (dev only): its vite dev server, launched with the context keys and grants given */
  const openDevServer = (app: LaunchableApp) => {
    if (!appDevOrigin(app.id)) return;
    setLaunch({ app });
  };

  /** an app that is only in the catalog: nothing is installed, so its dev server stands in for it */
  const openCatalogDevServer = (entry: CatalogEntry) =>
    openDevServer({
      id: entry.id,
      label: entry.label,
      serviceType: entry.type ?? null,
      contextKeys: entry.app?.contextKeys ?? [],
      grants: parseGrants(entry.app?.grants),
      publisherNpub: entry.publisherNpub,
    });

  /** an installed app's next version, tried before it is published: its dev server, under the grants this install was given */
  const openInstalledDevServer = (app: InstalledApp, label: string) =>
    openDevServer({
      id: app.id,
      label,
      serviceType: app.type ?? null,
      contextKeys: app.contextKeys,
      grants: app.grants,
      publisherNpub: app.publisherNpub,
    });

  const install = async (entry: CatalogEntry, config: Record<string, string>) => {
    const key = catalogKey(entry.publisherNpub, entry.id);
    setInstallingBusy(true);
    setInstallError(null);
    setPending((current) => ({ ...current, [key]: true }));
    try {
      // no environment: the backend puts apps in relaykit's own apps project. The card shows it
      // installing until dokploy reports the deployment finished — nothing to announce yet.
      const result = await trpc.deployService.mutate({ source: entry.source, config });
      requestedAs.current.set(result.composeId, 'install');
      // the first list after this may already report it settled: remember it was asked for, so that gets announced
      seenStates.current.set(result.composeId, 'installing');
      setInstalling(null);
      triggerRefresh();
    } catch (error) {
      dropPending(key);
      const message = errorMessage(error);
      setInstallError(message);
      toast.error(`install failed: ${message}`);
    } finally {
      setInstallingBusy(false);
    }
  };

  const retry = async (app: InstalledApp) => {
    try {
      const result = await trpc.redeployService.mutate({ composeId: app.composeId });
      // what it was asked as the first time round: a retried update is still an update
      requestedAs.current.set(app.composeId, requestedAs.current.get(app.composeId) ?? 'install');
      seenStates.current.set(app.composeId, 'installing');
      setAwaiting((current) => ({ ...current, [app.composeId]: result.previousDeploymentId }));
      triggerRefresh();
    } catch (error) {
      toast.error(`could not retry ${app.label}: ${errorMessage(error)}`);
    }
  };

  const startInstall = (entry: CatalogEntry) => {
    setInstallError(null);
    const config = Object.fromEntries(
      (entry.requiredConfig ?? [])
        .filter((f) => f.default !== undefined && f.default !== null && String(f.default).length > 0)
        .map((f) => [f.id, String(f.default)]),
    );
    // nothing to fill in → no modal, straight to install
    if (!(entry.requiredConfig ?? []).some((f) => !f.hideOnDeploy)) {
      void install(entry, config);
      return;
    }
    setInstallConfig(config);
    setInstalling(entry);
  };

  const handleInstall = async (payload: { environmentId: string; config: Record<string, string> }) => {
    if (installing) await install(installing, payload.config);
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
      const result = await trpc.updatePreset.mutate({ composeId: updating.composeId });
      // the card shows it installing until dokploy reports the deployment finished
      requestedAs.current.set(updating.composeId, 'update');
      seenStates.current.set(updating.composeId, 'installing');
      setAwaiting((current) => ({ ...current, [updating.composeId]: result.previousDeploymentId }));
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
  // installed apps are for launching, the rest are for deciding on: two lists, each with its own card
  const cataloged: InstalledCard[] = apps.flatMap((entry) => {
    const key = catalogKey(entry.publisherNpub, entry.id);
    const installed = installedByKey.get(key);
    return installed ? [{ key, entry, installed }] : [];
  });
  const availableEntries = apps.filter((entry) => !installedByKey.has(catalogKey(entry.publisherNpub, entry.id)));
  // when the catalog can't be read, the installs it would have matched still get their card, only without what a listing adds
  const catalogKeys = new Set(apps.map((entry) => catalogKey(entry.publisherNpub, entry.id)));
  const installedCards: InstalledCard[] = [
    ...cataloged,
    ...(catalogError ? [...installedByKey].filter(([key]) => !catalogKeys.has(key)).map(([key, installed]) => ({ key, entry: null, installed })) : []),
  ];
  const installedGroups = [
    {
      title: 'installed',
      note: null,
      empty: loaded && !servicesLoading && !servicesError && installedCards.length === 0 && uncataloged.length === 0 ? 'no apps installed yet — pick one below.' : null,
      cards: installedCards,
    },
    ...(uncataloged.length > 0
      ? [{ title: 'not in the catalog', note: 'installed without a listing — a draft test deploy from /create, an app whose listing is gone, or an install from before apps had releases', empty: null, cards: uncataloged }]
      : []),
  ];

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
      {installedGroups.map((group) => (
        <Stack key={group.title} gap="md">
          <Text fw={600} c="dimmed">{group.title}</Text>
          {group.note && <Text size="sm" c="dimmed">{group.note}</Text>}
          {group.empty && <Text size="sm" c="dimmed">{group.empty}</Text>}
          <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md" verticalSpacing="md">
            {group.cards.map(({ key, entry, installed }) => {
              const label = entry?.label ?? installed.label;
              const hasUpdate = !!entry && !!updates[installed.composeId]?.hasUpdate;
              // installing from the moment a deploy is requested (pending) until dokploy reports it finished
              const installingNow = !!pending[key] || installed.state === 'installing';
              const openable = installed.state === 'running' && !!installed.origin;
              // what the deploy in flight was asked as: an install, unless this app's was an update
              const action = requestedAs.current.get(installed.composeId) ?? 'install';
              return (
                <Card key={key} withBorder p="md" bg="var(--card-bg-installed)">
                  <Stack gap="md">
                    <AppCardHeader icon={entry?.icon} label={label}>
                      <Group gap={4}>
                        {installingNow ? (
                          <Badge variant="light" color="gray" size="xs">{action === 'update' ? 'updating' : 'installing'}</Badge>
                        ) : installed.state === 'failed' ? (
                          <Badge variant="light" color="red" size="xs">{action === 'update' ? 'update failed' : 'install failed'}</Badge>
                        ) : installed.state === 'stopped' ? (
                          <Badge variant="light" color="gray" size="xs">stopped</Badge>
                        ) : (
                          <>
                            {installed.version && <Badge variant="light" color="gray" size="xs">v{installed.version}</Badge>}
                            {hasUpdate && <Badge variant="light" color="orange" size="xs">{presetUpdateLabel(installed.version, updates[installed.composeId]?.newVersion ?? '?')}</Badge>}
                          </>
                        )}
                      </Group>
                    </AppCardHeader>
                    {installed.state === 'failed' && installed.error && (
                      <Code block mah={180} style={LOG_STYLE}>{installed.error}</Code>
                    )}
                    {installingNow ? (
                      <Group gap="xs">
                        <RubixLoader size={16} colors={[RubixLoaderColor.RelayKit]} />
                        <Text size="sm" c="dimmed">{action === 'update' ? 'updating…' : 'installing…'}</Text>
                      </Group>
                    ) : (
                      <Group justify="flex-start" gap="xs">
                        <Button size="sm" variant="light" color="relaykit" disabled={!openable} onClick={() => openInstalled(installed, label)}>
                          open
                        </Button>
                        {appDevOrigin(installed.id) && (
                          <Button size="sm" variant="subtle" color="gray" onClick={() => openInstalledDevServer(installed, label)}>
                            open dev server
                          </Button>
                        )}
                        {installed.state === 'failed' && (
                          <Button size="sm" variant="outline" color="relaykit" onClick={() => void retry(installed)}>
                            retry
                          </Button>
                        )}
                        {hasUpdate && installed.state === 'running' && (
                          <Button size="sm" variant="outline" color="relaykit" onClick={() => setUpdating({ appId: entry?.id ?? installed.id, composeId: installed.composeId })}>
                            review update
                          </Button>
                        )}
                        <Button size="sm" variant="subtle" color="gray" onClick={() => setUninstalling({ label, composeId: installed.composeId })}>
                          uninstall
                        </Button>
                      </Group>
                    )}
                    {installed.state === 'running' && !installed.origin && (
                      <Text size="xs" c="dimmed">installed, but its address can't be resolved — update or uninstall it.</Text>
                    )}
                  </Stack>
                </Card>
              );
            })}
          </SimpleGrid>
        </Stack>
      ))}

      <Stack gap="md">
        <Text fw={600} c="dimmed">available</Text>
        {!loaded && (
          <Group gap="xs">
            <RubixLoader size={16} colors={[RubixLoaderColor.RelayKit]} />
            <Text size="sm" c="dimmed">loading apps…</Text>
          </Group>
        )}
        {loaded && availableEntries.length === 0 && !catalogError && (
          <Text size="sm" c="dimmed">no apps in the catalog yet.</Text>
        )}
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md" verticalSpacing="md">
          {availableEntries.map((entry) => {
            const key = catalogKey(entry.publisherNpub, entry.id);
            const grants = parseGrants(entry.app?.grants);
            return (
              <Card key={key} withBorder p="md" bg="var(--card-bg-available)">
                <Stack gap="md">
                  <AppCardHeader icon={entry.icon} label={entry.label}>
                    <Text size="sm" c="dimmed">{entry.description}</Text>
                  </AppCardHeader>
                  <Group gap="xs">
                    <Badge variant="light" color="relaykit" size="xs">v{entry.source.version}</Badge>
                    {entry.publisherNpub && (
                      <Badge variant="light" color="gray" size="xs" title={entry.publisherNpub}>{shortNpub(entry.publisherNpub)}</Badge>
                    )}
                  </Group>
                  {grants.length > 0 && (
                    <Group gap={4}>
                      <Text size="xs" c="dimmed">can ask relaykit to:</Text>
                      {grants.map((grant) => (
                        <Badge key={grant} variant="outline" color="gray" size="xs">{grant}</Badge>
                      ))}
                    </Group>
                  )}
                  <Group justify="flex-start" gap="xs">
                    <Button size="sm" variant="light" color="relaykit" loading={!!pending[key]} onClick={() => startInstall(entry)}>
                      install
                    </Button>
                    {appDevOrigin(entry.id) && (
                      <Button size="sm" variant="subtle" color="gray" onClick={() => openCatalogDevServer(entry)}>
                        open dev server
                      </Button>
                    )}
                  </Group>
                </Stack>
              </Card>
            );
          })}
        </SimpleGrid>
      </Stack>
    </Stack>
  );
};
