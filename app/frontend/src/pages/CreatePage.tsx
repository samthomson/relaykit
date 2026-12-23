import { useEffect, useMemo, useState } from 'react';
import { Badge, Button, Chip, Group, Modal, Paper, Select, Stack, Switch, Text, Textarea, TextInput } from '@mantine/core';
import { IconExternalLink } from '@tabler/icons-react';
import { useDisclosure } from '@mantine/hooks';
import { SimplePool } from 'nostr-tools/pool';
import { toast } from 'sonner';
import { bumpPatch, buildAppTemplate, buildReleaseTemplate, isValidPresetVersion, PRESET_APP_ENTRYPOINT_VAR, unpinnedRefusal, unpinnedReferences, type CatalogEntry, type ExtraFile, type PrefillPreset, type PresetExtraDomain, type PresetField, type PresetReleasePayload } from '../../../shared/preset-events';
import { SERVICE_TYPE, type ServiceType } from '../../../shared/serviceType';
import { EMBEDDED_APP_CONTEXT_KEYS, EMBEDDED_APP_GRANTS, type EmbeddedAppGrant } from '../../../shared/embeddedBridge';
import { trpc } from '../trpc';
import { FormSection } from '../components/FormSection';
import { IconUploaderModal } from '../components/IconUploaderModal';
import { checkNostrExtension, describeRejections, getNostrPublicKey, publishToRelays, releaseCoordinateTaken, signNostrEvent } from '../lib/nostr';

const COMPOSE_SCAFFOLD = `# Routing is configured via Dokploy's Domains API, not Traefik labels here.
# Use {{DEPLOY_SUFFIX}} in volume names so each deployment gets its own volume.
services:
  my-service:
    image: docker.io/scsibug/nostr-rs-relay:0.10.0  # a full version or a digest (repo@sha256:...), never latest
    restart: unless-stopped
    volumes:
      - my_data_{{DEPLOY_SUFFIX}}:/data
    expose:
      - "8080"
    networks:
      - dokploy-network

volumes:
  my_data_{{DEPLOY_SUFFIX}}:

networks:
  dokploy-network:
    external: true
`;
const TYPE_OPTIONS = Object.values(SERVICE_TYPE)
const slugify = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

/** Routing target auto-detected from the compose text: the first service attached to
 * dokploy-network (the routable one — multi-service presets keep sidecars on private
 * networks), falling back to the first service; port = its first exposed port. */
const routingFromCompose = (compose: string): { serviceName: string; port: string } => {
  const blocks = compose.split(/^ {2}(?=[a-z0-9_-]+:$)/m).slice(1)
  const nameOf = (block: string) => /^([a-z0-9_-]+):$/m.exec(block)?.[1] ?? ''
  const routable =
    blocks.find((block) => block.includes('dokploy-network') && /expose:/.test(block)) ??
    blocks.find((block) => /expose:/.test(block)) ?? ''
  return {
    serviceName: nameOf(routable),
    port: /expose:\s*\n\s*-\s*"?(\d+)/.exec(routable)?.[1] ?? '',
  }
}


/** Author custom services: write a compose, deploy it here to test, then publish it as nostr events anyone can install. */
export const CreatePage = () => {
  const [name, setName] = useState('');
  const [type, setType] = useState<string>('relay');
  const [emoji, setEmoji] = useState('');
  const [iconUrl, setIconUrl] = useState('');
  const [summary, setSummary] = useState('');
  const [description, setDescription] = useState('');
  const [repository, setRepository] = useState('');
  const [isApp, setIsApp] = useState(false);
  const [contextKeys, setContextKeys] = useState<string[]>([]);
  const [grants, setGrants] = useState<EmbeddedAppGrant[]>([]);
  const [compose, setCompose] = useState(COMPOSE_SCAFFOLD);
  const [extraFiles, setExtraFiles] = useState<ExtraFile[]>([]);
  const [configFields, setConfigFields] = useState<PresetField[]>([]);
  const [domainConfigKey, setDomainConfigKey] = useState('');
  const [extraDomains, setExtraDomains] = useState<PresetExtraDomain[]>([]);
  const [version, setVersion] = useState('1.0.0');
  const [notes, setNotes] = useState('');
  const [catalogPresets, setCatalogPresets] = useState<PrefillPreset[]>([]);
  const [fixedAppId, setFixedAppId] = useState<string | null>(null);
  const [deploying, setDeploying] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [catalogRelays, setCatalogRelays] = useState<string[]>([]);
  const [uploadOpen, { open: openUpload, close: closeUpload }] = useDisclosure(false);
  const [prefillOpen, { open: openPrefill, close: closePrefill }] = useDisclosure(false);

  useEffect(() => {
    const load = async () => {
      try {
        const [settings, catalog] = await Promise.all([
          trpc.getCatalogSettings.query(),
          trpc.presetCatalog.query().catch(() => null),
        ]);
        setCatalogRelays(settings.relays);
        setCatalogPresets(
          (catalog?.presets ?? []).map((p: CatalogEntry) => ({
            id: p.id,
            label: p.label,
            summary: p.description,
            type: p.type,
            repo: p.repo,
            icon: p.icon,
            version: p.source.version,
            eventId: p.source.eventId,
            readme: p.readme,
            isApp: p.app !== undefined,
          })),
        );
      } catch {
        // publish surfaces a clear error if no catalog relays are reachable
      }
    };
    void load();
  }, []);

  const appId = fixedAppId ?? slugify(name);
  const derivedRouting = useMemo(() => routingFromCompose(compose), [compose]);
  const routingOk = !!derivedRouting.serviceName && !!derivedRouting.port;
  // A path-routed app (no domain of its own) is served on its own port: its compose must route on
  // the entrypoint relaykit assigns there, or it would land on the dashboard's own origin.
  const pathRoutedApp = isApp && !domainConfigKey.trim();
  const needsAppEntrypoint = pathRoutedApp && !compose.includes(PRESET_APP_ENTRYPOINT_VAR);
  const formValid = appId.length > 0 && !!name.trim() && compose.includes('services:') && routingOk && (!isApp || contextKeys.length > 0) && !needsAppEntrypoint;


const prefillFrom = async (eventId: string) => {
  try {
    const catalogPreset = catalogPresets.find((p) => p.eventId === eventId);
    if (!catalogPreset) return;
    const release = await trpc.presetReleaseContent.query({ eventId });
    setFixedAppId(catalogPreset.id);
    setName(catalogPreset.label);
    if (catalogPreset.type) setType(catalogPreset.type);
    if (catalogPreset.summary) setSummary(catalogPreset.summary);
    if (catalogPreset.repo) setRepository(catalogPreset.repo);
    if (catalogPreset.icon) {
      if (/^https?:\/\//.test(catalogPreset.icon)) setIconUrl(catalogPreset.icon);
      else setEmoji(catalogPreset.icon);
    }
    setConfigFields(release.payload.config ?? []);
    setDomainConfigKey(release.payload.domainConfigKey ?? '');
    setIsApp(!!release.payload.app);
    setContextKeys(release.payload.app?.contextKeys ?? []);
    setGrants(release.payload.app?.grants ?? []);
    setCompose(release.payload.files['docker-compose.yml'] ?? COMPOSE_SCAFFOLD);
    setExtraFiles(
      Object.entries(release.payload.files)
        .filter(([file]) => file !== 'docker-compose.yml')
        .map(([name, content]) => ({ name, content })),
    );
    setNotes('');
    setVersion(''); // left empty on purpose: the version is a decision, not a guess
    toast.success(`loaded ${catalogPreset.id} v${release.version} — set the version of the new release`);
  } catch (e: unknown) {
    toast.error(`prefill failed: ${e instanceof Error ? e.message : String(e)}`);
  }
};

  const deployTest = async () => {
    setDeploying(true);
    try {
      const result = await trpc.deployCustomService.mutate({
        appId,
        label: name,
        composeFile: compose,
        internalPort: Number(derivedRouting.port),
        type,
        icon: emoji || undefined,
        serviceName: derivedRouting.serviceName || undefined,
        ...(domainConfigKey.trim() ? { domainConfigKey: domainConfigKey.trim().toUpperCase() } : {}),
        ...(isApp && contextKeys.length > 0 ? { app: { contextKeys, ...(grants.length > 0 ? { grants } : {}) } } : {}),
      });
      toast.success(result.message);
    } catch (e: unknown) {
      toast.error(`deploy failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setDeploying(false);
    }
  };

  const publish = async () => {
    if (!isValidPresetVersion(version)) {
      toast.error('version must be X.Y.Z (e.g. 1.2.0)');
      return;
    }
    if (!notes.trim()) {
      toast.error('write the changelog first: it is what users see when they update');
      return;
    }
    const unpinned = [compose, ...extraFiles.filter((f) => /\.ya?ml$/.test(f.name.trim())).map((f) => f.content)].flatMap(unpinnedReferences);
    if (unpinned.length > 0) {
      toast.error(unpinnedRefusal(unpinned));
      return;
    }
    if (!(await checkNostrExtension())) {
      toast.error('a nostr extension (NIP-07) is required to publish');
      return;
    }
    const pk = await getNostrPublicKey();
    if (catalogRelays.length > 0 && (await releaseCoordinateTaken(pk, appId, version, catalogRelays))) {
      toast.error(`v${version} is already published — a version is a one-off; bump it (e.g. ${bumpPatch(version)}) to publish again`);
      return;
    }
    setPublishing(true);
    try {
      const payload: PresetReleasePayload = {
        notes,
        files: { 'docker-compose.yml': compose, ...Object.fromEntries(extraFiles.filter((f) => f.name.trim()).map((f) => [f.name.trim(), f.content])) },
        config: configFields,
        internalPort: Number(derivedRouting.port),
        ...(domainConfigKey.trim() ? { domainConfigKey: domainConfigKey.trim().toUpperCase() } : {}),
        ...(extraDomains.filter((d) => d.configKey.trim() && d.serviceName.trim()).length > 0
          ? { extraDomains: extraDomains.filter((d) => d.configKey.trim() && d.serviceName.trim()).map((d) => ({ configKey: d.configKey.trim().toUpperCase(), serviceName: d.serviceName.trim(), internalPort: Number(d.internalPort) })) }
          : {}),
        serviceName: derivedRouting.serviceName,
        ...(isApp && contextKeys.length > 0 ? { app: { contextKeys, ...(grants.length > 0 ? { grants } : {}) } } : {}),
      };
      const releaseTemplate = buildReleaseTemplate(appId, version, payload);
      const release = await signNostrEvent({
        kind: releaseTemplate.kind,
        created_at: Math.floor(Date.now() / 1000),
        tags: releaseTemplate.tags,
        content: releaseTemplate.content,
      });
      const appTemplate = buildAppTemplate(
        appId,
        { name, summary, description, emoji: emoji || undefined, icon: iconUrl.trim() || undefined, type, repository: repository || undefined, ...(isApp ? { isApp: true } : {}) },
        release.id,
      );
      const app = await signNostrEvent({
        kind: appTemplate.kind,
        created_at: Math.floor(Date.now() / 1000),
        tags: appTemplate.tags,
        content: appTemplate.content,
      });

      const targets = catalogRelays;
      if (targets.length === 0) throw new Error('no catalog relays configured (see settings)');
      const pool = new SimplePool();
      const releaseResult = await publishToRelays(pool, targets, release);
      const appResult = await publishToRelays(pool, targets, app);
      pool.close(targets);
      if (releaseResult.accepted + appResult.accepted === 0)
        throw new Error(`no relay accepted the events: ${describeRejections([...releaseResult.rejections, ...appResult.rejections])}`);
      toast.success(
        `published ${appId}@${version} — ${releaseResult.accepted}/${targets.length} relays took the release, ${appResult.accepted}/${targets.length} the listing`,
      );
    } catch (e: unknown) {
      toast.error(`publish failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setPublishing(false);
    }
  };

  return (
    <Stack gap="md" maw={860}>
      <Group justify="space-between" align="center" wrap="wrap" gap="sm">
        <Text size="sm" c="dimmed" style={{ flex: 1, minWidth: 240 }}>
          author a service, deploy it here to test, then publish it as nostr events anyone can install.
        </Text>
        <Button variant="outline" color="relaykit" size="xs" style={{ height: 30 }} rightSection={<IconExternalLink size={12} />} onClick={openPrefill} disabled={catalogPresets.length === 0}>
          prefill from existing
        </Button>
      </Group>
      <Modal opened={prefillOpen} onClose={closePrefill} title="prefill from an existing preset" size="lg" centered styles={{ body: { maxHeight: '70vh', overflow: 'auto' } }}>
        <Stack gap="xs">
          <Text size="xs" c="dimmed">loads the preset's listing + latest release and locks the id — publish to create its next version.</Text>
          {catalogPresets.map((p) => (
            <Paper
              key={p.eventId}
              withBorder
              p="sm"
              style={{ cursor: 'pointer' }}
              onClick={() => {
                closePrefill();
                void prefillFrom(p.eventId);
              }}
            >
              <Group justify="space-between" wrap="nowrap" gap="sm">
                <Stack gap={2} style={{ minWidth: 0 }}>
                  <Text size="sm" fw={500}>{p.label}</Text>
                  <Text size="xs" c="dimmed">{p.id}</Text>
                </Stack>
                <Badge variant="light" color="relaykit" size="sm">v{p.version}</Badge>
              </Group>
            </Paper>
          ))}
        </Stack>
      </Modal>

      <FormSection title="service" description="what it is — this becomes its catalog entry.">
        <Stack gap="sm">
          {fixedAppId && (
            <Group gap="xs" wrap="nowrap">
              <Badge variant="light" color="relaykit">updating: {fixedAppId}</Badge>
              <Button variant="subtle" size="compact-xs" color="relaykit" onClick={() => setFixedAppId(null)}>start a new service instead</Button>
            </Group>
          )}
          <Group grow gap="sm" wrap="wrap">
            <TextInput
              label="name"
              description="display name — can be renamed anytime"
              placeholder="my relay"
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
            />
          </Group>
          <div>
            <Text size="sm" fw={500}>type</Text>
            <Text size="xs" c="dimmed" mb={6}>groups the service in catalogs — pick one or type your own</Text>
            <Group gap="sm" wrap="wrap">
              <Chip.Group multiple={false} value={TYPE_OPTIONS.includes(type as ServiceType) ? type : ''} onChange={(v) => { if (v) setType(v); }}>
                {TYPE_OPTIONS.map((t) => (
                  <Chip key={t} value={t} size="sm" color="relaykit">{t}</Chip>
                ))}
              </Chip.Group>
              <TextInput
                placeholder="custom…"
                size="xs"
                styles={{ input: { height: 30 } }}
                value={TYPE_OPTIONS.includes(type as ServiceType) ? '' : type}
                onChange={(e) => setType(e.currentTarget.value)}
                style={{ width: 180 }}
              />
            </Group>
          </div>
          <div>
            <Text size="sm" fw={500}>icon</Text>
            <Text size="xs" c="dimmed" mb={6}>an image is preferred — upload one or paste a url; an emoji glyph is the fallback</Text>
            <Stack gap="xs">
              <Group wrap="nowrap" gap="xs">
                <Button variant="outline" color="relaykit" size="xs" style={{ height: 30 }} rightSection={<IconExternalLink size={12} />} onClick={openUpload}>upload image</Button>
                <TextInput size="xs" styles={{ input: { height: 30 } }} placeholder="…or paste an https url" value={iconUrl} onChange={(e) => setIconUrl(e.currentTarget.value)} style={{ flex: 1 }} />
              </Group>
              <TextInput label="emoji fallback" placeholder="⚡" value={emoji} onChange={(e) => setEmoji(e.currentTarget.value)} w={120} />
            </Stack>
          </div>
          <Switch
            label="embeddable app"
            description={`installs from the apps page and runs inside the relaykit dashboard — a path-routed app's compose routes on entrypoints=${PRESET_APP_ENTRYPOINT_VAR} (no domain needed)`}
            checked={isApp}
            onChange={(e) => setIsApp(e.currentTarget.checked)}
          />
          {isApp && (
            <Stack gap="xs">
              <div>
                <Text size="sm" fw={500}>context keys</Text>
                <Text size="xs" c="dimmed" mb={6}>what relaykit passes into the app's launch url</Text>
                <Chip.Group multiple value={contextKeys} onChange={setContextKeys}>
                  <Group gap="xs">
                    {EMBEDDED_APP_CONTEXT_KEYS.map((key) => (
                      <Chip key={key} value={key} size="sm" color="relaykit">{key}</Chip>
                    ))}
                  </Group>
                </Chip.Group>
              </div>
              <div>
                <Text size="sm" fw={500}>bridge grants</Text>
                <Text size="xs" c="dimmed" mb={6}>what the app may ask the dashboard for — session, identity, vetted signing</Text>
                <Chip.Group multiple value={grants} onChange={(values) => setGrants(values.filter((v): v is EmbeddedAppGrant => (EMBEDDED_APP_GRANTS as readonly string[]).includes(v)))}>
                  <Group gap="xs">
                    {EMBEDDED_APP_GRANTS.map((grant) => (
                      <Chip key={grant} value={grant} size="sm" color="relaykit">{grant}</Chip>
                    ))}
                  </Group>
                </Chip.Group>
              </div>
            </Stack>
          )}
          <TextInput
            label="summary"
            description="one line shown next to the service in catalogs"
            placeholder="a fast nostr relay"
            value={summary}
            onChange={(e) => setSummary(e.currentTarget.value)}
          />
          <Textarea
            label="description"
            description="markdown — the service's catalog page: what it does, config tips"
            autosize
            minRows={4}
            value={description}
            onChange={(e) => setDescription(e.currentTarget.value)}
          />
          <TextInput
            label="repository"
            description="optional — where the source lives"
            placeholder="https://github.com/…"
            value={repository}
            onChange={(e) => setRepository(e.currentTarget.value)}
          />
        </Stack>
      </FormSection>
      <FormSection title="config" description="the fields installers fill in when deploying (domains, keys, relays) — values are injected as env vars into the compose.">
        <Stack gap="sm">
          {configFields.length === 0 && (
            <Text size="xs" c="dimmed">no config fields — installers deploy with whatever the compose embeds.</Text>
          )}
          {configFields.map((field, index) => (
            <Paper key={index} withBorder p="sm">
              <Stack gap="xs">
                <Group grow gap="sm" wrap="wrap">
                  <TextInput
                    label="env id"
                    placeholder="RELAY_HOST"
                    size="xs"
                    value={field.id}
                    onChange={(e) => setConfigFields(configFields.map((f, i) => (i === index ? { ...f, id: e.currentTarget.value.toUpperCase() } : f)))}
                  />
                  <TextInput
                    label="label"
                    placeholder="relay domain"
                    size="xs"
                    value={field.name}
                    onChange={(e) => setConfigFields(configFields.map((f, i) => (i === index ? { ...f, name: e.currentTarget.value } : f)))}
                  />
                  <Select
                    label="type"
                    size="xs"
                    data={['string', 'domain', 'boolean', 'npub', 'relays']}
                    value={field.type ?? 'string'}
                    onChange={(v) => setConfigFields(configFields.map((f, i) => (i === index ? { ...f, type: (v ?? 'string') as PresetField['type'] } : f)))}
                  />
                  <Switch
                    label="required"
                    size="xs"
                    checked={!!field.required}
                    onChange={(e) => setConfigFields(configFields.map((f, i) => (i === index ? { ...f, required: e.currentTarget.checked } : f)))}
                  />
                  <Button variant="subtle" color="red" size="xs" onClick={() => setConfigFields(configFields.filter((_, i) => i !== index))}>remove</Button>
                </Group>
                <Group grow gap="sm" wrap="wrap">
                  <TextInput
                    label="description"
                    placeholder="shown under the field"
                    size="xs"
                    value={field.description ?? ''}
                    onChange={(e) => setConfigFields(configFields.map((f, i) => (i === index ? { ...f, description: e.currentTarget.value } : f)))}
                  />
                  <TextInput
                    label="default"
                    placeholder="prefilled value"
                    size="xs"
                    value={field.default ?? ''}
                    onChange={(e) => setConfigFields(configFields.map((f, i) => (i === index ? { ...f, default: e.currentTarget.value } : f)))}
                  />
                </Group>
              </Stack>
            </Paper>
          ))}
          <Group>
            <Button variant="outline" color="relaykit" size="xs" onClick={() => setConfigFields([...configFields, { id: '', name: '', type: 'string' }])}>add field</Button>
            <Button
              variant="light"
              color="relaykit"
              size="xs"
              onClick={() => void (async () => {
                try {
                  const parsed = JSON.parse(await navigator.clipboard.readText()) as unknown
                  if (!Array.isArray(parsed)) throw new Error('clipboard is not a field array')
                  const fields = parsed.filter(
                    (f): f is PresetField => !!f && typeof f === 'object' && typeof (f as PresetField).id === 'string' && typeof (f as PresetField).name === 'string',
                  )
                  if (fields.length === 0) throw new Error('no valid fields in clipboard')
                  setConfigFields([...configFields, ...fields])
                  toast.success(`pasted ${fields.length} field${fields.length === 1 ? '' : 's'}`)
                } catch (e) {
                  toast.error(`paste failed: ${e instanceof Error ? e.message : String(e)}`)
                }
              })()}
            >
              paste json
            </Button>
          </Group>

          <TextInput
            label="domain env id"
            description="which config field holds the public host — defaults to RELAY_HOST (e.g. BLOSSOM_HOST, NSITE_ROUTER_HOST)"
            placeholder="RELAY_HOST (default)"
            value={domainConfigKey}
            onChange={(e) => setDomainConfigKey(e.currentTarget.value)}
          />
          <div>
            <Text size="sm" fw={500} mb={6}>extra domains</Text>
            <Text size="xs" c="dimmed" mb={6}>extra public hosts routed to sidecar containers (e.g. an ntfy server)</Text>
            <Stack gap="sm">
              {extraDomains.map((domain, index) => (
                <Group key={index} grow gap="sm" wrap="wrap" align="flex-end">
                  <TextInput
                    label="env id"
                    placeholder="NTFY_DOMAIN"
                    size="xs"
                    value={domain.configKey}
                    onChange={(e) => setExtraDomains(extraDomains.map((d, i) => (i === index ? { ...d, configKey: e.currentTarget.value.toUpperCase() } : d)))}
                  />
                  <TextInput
                    label="container"
                    placeholder="ntfy"
                    size="xs"
                    value={domain.serviceName}
                    onChange={(e) => setExtraDomains(extraDomains.map((d, i) => (i === index ? { ...d, serviceName: e.currentTarget.value } : d)))}
                  />
                  <TextInput
                    label="port"
                    placeholder="80"
                    size="xs"
                    value={String(domain.internalPort)}
                    onChange={(e) => setExtraDomains(extraDomains.map((d, i) => (i === index ? { ...d, internalPort: Number(e.currentTarget.value) || 0 } : d)))}
                  />
                  <Button variant="subtle" color="red" size="xs" onClick={() => setExtraDomains(extraDomains.filter((_, i) => i !== index))}>remove</Button>
                </Group>
              ))}
              <Group>
                <Button variant="outline" color="relaykit" size="xs" onClick={() => setExtraDomains([...extraDomains, { configKey: '', serviceName: '', internalPort: 80 }])}>add extra domain</Button>
              </Group>
            </Stack>
          </div>
        </Stack>
      </FormSection>

      <FormSection title="compose" description="the docker-compose.yml preset users will run — deploy it here first to test.">
        <Stack gap="sm">
          <Textarea
            label="docker-compose.yml"
            description="the first service and its expose: port are used for routing automatically"
            autosize
            minRows={14}
            ff="monospace"
            styles={{ input: { fontSize: 12, lineHeight: 1.5 } }}
            value={compose}
            onChange={(e) => setCompose(e.currentTarget.value)}
          />
          {!routingOk && (
            <Text size="xs" c="red">couldn't find a service with an exposed port in your compose — add an expose: entry.</Text>
          )}
          {needsAppEntrypoint && (
            <Text size="xs" c="red">
              a path-routed app is served on its own port — its traefik router needs{' '}
              <Text span ff="monospace">entrypoints={PRESET_APP_ENTRYPOINT_VAR}</Text> (relaykit fills it in at install), or give the app a domain field instead.
            </Text>
          )}
          <div>
            <Text size="sm" fw={500} mb={6}>extra files</Text>
            <Stack gap="sm">
              {extraFiles.map((file, index) => (
                <Paper key={index} withBorder p="sm">
                  <Stack gap="xs">
                    <Group justify="space-between" wrap="nowrap" gap="sm">
                      <TextInput
                        placeholder="config/strfry.conf"
                        value={file.name}
                        onChange={(e) => setExtraFiles(extraFiles.map((f, i) => (i === index ? { ...f, name: e.currentTarget.value } : f)))}
                        style={{ flex: 1 }}
                        size="xs"
                      />
                      <Button variant="subtle" color="red" size="xs" onClick={() => setExtraFiles(extraFiles.filter((_, i) => i !== index))}>remove</Button>
                    </Group>
                    <Textarea
                      autosize
                      minRows={4}
                      ff="monospace"
                      styles={{ input: { fontSize: 12, lineHeight: 1.5 } }}
                      value={file.content}
                      onChange={(e) => setExtraFiles(extraFiles.map((f, i) => (i === index ? { ...f, content: e.currentTarget.value } : f)))}
                    />
                  </Stack>
                </Paper>
              ))}
              <Group>
                <Button variant="outline" color="relaykit" size="xs" onClick={() => setExtraFiles([...extraFiles, { name: '', content: '' }])}>add file</Button>
              </Group>
            </Stack>
          </div>
        </Stack>
      </FormSection>

      <FormSection title="release" description="publishing creates a permanent nostr version — users running older versions see the changelog and can update in one click.">
        <Stack gap="sm">
          <Group grow gap="sm" wrap="wrap">
            <TextInput
              label="version"
              description="bump for every publish"
              placeholder="1.0.0"
              value={version}
              onChange={(e) => setVersion(e.currentTarget.value)}
              error={version && !isValidPresetVersion(version) ? 'X.Y.Z' : undefined}
            />
          </Group>
          <Textarea
            label="changelog"
            description="what changed in this version — shown to users when they update"
            withAsterisk
            autosize
            minRows={2}
            value={notes}
            onChange={(e) => setNotes(e.currentTarget.value)}
          />
          <Group justify="flex-end">
            <Button variant="outline" color="relaykit" disabled={!formValid} loading={deploying} onClick={() => void deployTest()}>
              deploy &amp; test here
            </Button>
            <Button color="relaykit" disabled={!formValid || !isValidPresetVersion(version) || !notes.trim()} loading={publishing} onClick={() => void publish()}>
              publish to nostr
            </Button>
          </Group>
        </Stack>
      </FormSection>

      <IconUploaderModal opened={uploadOpen} onClose={closeUpload} onUploaded={setIconUrl} />
    </Stack>
  );
};
