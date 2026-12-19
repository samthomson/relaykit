/**
 * Presets as nostr events — NIP-82 profile (draft, nostr-protocol/nips#2526).
 * See docs/preset-events.md for the design.
 *
 * Two kinds:
 *  - 32267 (addressable)  the service/app catalog entry, one per service
 *  - 30063 (addressable)  one release per version, `d` = `<app-id>@<version>`
 *
 * Releases carry the full preset payload inline in `content` (relay-only
 * distribution); `f` tags mark the platform (`relaykit` filter key,
 * `docker-compose` runtime signal). Extension tags beyond the spec:
 *  - on 32267: `emoji` (glyph icon) and `e` (current release id, O(1) update check)
 *  - on 30063: `min_allowed_version` (security floor, cyberspace-mcp precedent)
 */

import { EMBEDDED_APP_GRANTS, type EmbeddedAppGrant } from './embeddedBridge'

export const PRESET_APP_KIND = 32267
export const PRESET_RELEASE_KIND = 30063

export const PRESET_PLATFORM_RELAYKIT = 'relaykit'
export const PRESET_PLATFORM_DOCKER = 'docker-compose'
export const PRESET_RELEASE_CHANNEL = 'stable'

/** Payload must stay well under relay event caps (strfry default: 65536B normalized JSON). */
export const PRESET_MAX_PAYLOAD_BYTES = 50 * 1024

/** Install-record env vars written onto the dokploy compose row (see docs/preset-events.md). */
export const PRESET_ENV_KEYS = {
  pubkey: 'RELAYKIT_PRESET_PUBKEY',
  appId: 'RELAYKIT_PRESET_APPID',
  eventId: 'RELAYKIT_PRESET_EVENT_ID',
  version: 'RELAYKIT_PRESET_VERSION',
  /** custom (authored in-app) services carry their whole metadata blob in this env var */
  customMeta: 'RELAYKIT_CUSTOM_META',
  /** path-routed apps: the port relaykit assigned them and the traefik entrypoint that serves it.
   * An app's compose routes with `entrypoints=${RELAYKIT_APP_ENTRYPOINT}` (see docs). */
  appPort: 'RELAYKIT_APP_PORT',
  appEntrypoint: 'RELAYKIT_APP_ENTRYPOINT',
} as const

/** The one template variable a path-routed app's compose must route on
 * (`entrypoints=${RELAYKIT_APP_ENTRYPOINT}`): relaykit fills it with the app's own traefik
 * entrypoint at install. A release without it is rejected — its router would otherwise land on
 * the dashboard's own origin. */
export const PRESET_APP_ENTRYPOINT_VAR = '${RELAYKIT_APP_ENTRYPOINT}'

// ---------- preset shape (single home for FE + BE; supersedes trpc.ts locals) ----------

export type PresetFieldType = 'string' | 'boolean' | 'domain' | 'npub' | 'relays'

export type PresetField = {
  id: string
  name: string
  type?: PresetFieldType
  required?: boolean
  default?: string
  description?: string
  placeholder?: string
  /** for 'domain' fields: suggested subdomain prefix, prefills <subdomain>.<relaykit host> */
  subdomain?: string
  /** keep the deploy modal minimal: hide this field there, but keep it in the post-deploy config editor */
  hideOnDeploy?: boolean
}

export type PresetExtraDomain = { configKey: string; serviceName: string; internalPort: number }

/** Marker `t` tag value on a 32267 that lists an embeddable app rather than a plain service. */
export const PRESET_APP_TYPE_TAG = 'app'

/**
 * App payload on a 30063: everything relaykit needs to run the app's UI inside the dashboard.
 * Services don't carry this; an app is a preset whose release does.
 */
export type PresetAppPayload = {
  /** context keys the app wants in its launch URL (relay, server, relays, npub, …) — relaykit
   * builds the query string from its own knowledge, the app only declares what it accepts. */
  contextKeys: string[]
  /** closed vocabulary of bridge capabilities (embeddedBridge.EMBEDDED_APP_GRANTS) */
  grants?: EmbeddedAppGrant[]
}

/** Everything needed to deploy one release — the `content` JSON of a 30063. */
export type PresetReleasePayload = {
  notes: string
  /** file path → verbatim text; must include `docker-compose.yml` */
  files: Record<string, string>
  config: PresetField[]
  internalPort: number
  /** compose service Traefik routes to — required, a release without it can't get a domain */
  serviceName: string
  domainConfigKey?: string
  extraDomains?: PresetExtraDomain[]
  /** present when this release ships an embeddable app (not just a headless service) */
  app?: PresetAppPayload
}

/** Deployable preset metadata — the shape bundled metadata.json files, nostr releases, and
 * custom-service env blobs are all resolved into. */
export type PresetMetadata = {
  id: string
  label: string
  description?: string
  type?: string
  serviceName?: string
  version?: string
  internalPort: number
  domainConfigKey?: string
  /** additional public domains for sidecar containers (e.g. pulse's bundled ntfy server) */
  extraDomains?: PresetExtraDomain[]
  requiredConfig: PresetField[]
  repo?: string
  icon?: string
  app?: PresetAppPayload
}

/** Validate an untrusted JSON value (bundled metadata.json, custom-service env blob) as PresetMetadata. */
export const parsePresetMetadata = (value: unknown): PresetMetadata | null => {
  if (!isPlainObject(value)) return null
  if (typeof value.id !== 'string' || typeof value.label !== 'string' || typeof value.internalPort !== 'number') return null
  const app = parseAppPayload(value.app)
  return {
    id: value.id,
    label: value.label,
    ...(typeof value.version === 'string' ? { version: value.version } : {}),
    ...(typeof value.description === 'string' ? { description: value.description } : {}),
    ...(typeof value.serviceName === 'string' ? { serviceName: value.serviceName } : {}),
    ...(typeof value.type === 'string' ? { type: value.type } : {}),
    internalPort: value.internalPort,
    ...(typeof value.domainConfigKey === 'string' ? { domainConfigKey: value.domainConfigKey } : {}),
    ...(Array.isArray(value.extraDomains) ? { extraDomains: value.extraDomains as PresetExtraDomain[] } : {}),
    requiredConfig: parsePresetFields(value.requiredConfig),
    ...(typeof value.repo === 'string' ? { repo: value.repo } : {}),
    ...(typeof value.icon === 'string' ? { icon: value.icon } : {}),
    ...(app ? { app } : {}),
  }
}

/** A 32267 merged with one of its 30063 releases — the shape deploy code consumes. */
export type ResolvedPreset = {
  id: string
  label: string
  description?: string
  type?: string
  serviceName?: string
  internalPort: number
  domainConfigKey?: string
  extraDomains?: PresetExtraDomain[]
  requiredConfig: PresetField[]
  /** full markdown description from the 32267 listing */
  readme?: string
  repo?: string
  icon?: string
  /** app payload when this preset is an embeddable app; absent for plain services */
  app?: PresetAppPayload
  source: {
    pubkey: string
    appId: string
    version: string
    eventId: string
  }
  notes: string
  files: Record<string, string>
}

// ---------- events (nostr-tools Event shape, re-declared to avoid importing nostr-tools in shared) ----------

export type NostrEvent = {
  id: string
  pubkey: string
  created_at: number
  kind: number
  tags: string[][]
  content: string
  sig: string
}

// ---------- version handling ----------
// Strict X.Y.Z (1-6 digits per part), optional pre-release suffix — "latest" is the
// highest version, never the newest event; an overwritten same-version release wins
// by created_at (cyberspace-mcp rules).


const VERSION_RE = /^v?(\d{1,6})(?:\.(\d{1,6}))?(?:\.(\d{1,6}))?(?:-[\w.]+)?$/

/** checkPresetUpdates response — per deployed compose id; null = not installed from nostr. */

/** Trimmed catalog entry used by the authoring prefill picker. */
export type PrefillPreset = {
  id: string
  label: string
  summary?: string
  type?: string
  isApp?: boolean
  repo?: string
  icon?: string
  readme?: string
  version: string
  eventId: string
}
export type PresetUpdateStatus = { hasUpdate: boolean; newVersion: string | null; notes: string | null; newEventId: string | null } | null

/** One extra (non-compose) file in an authored release payload. */
export type ExtraFile = { name: string; content: string }
export type PresetUpdatesByComposeId = Record<string, PresetUpdateStatus>


/** getCatalogSettings response — identity + the instance's user-managed catalog relay list (NIP-65 as suggestions). */
export type CatalogSettings = { ownerNpub: string | null; relays: string[]; relaySuggestions: string[] }
/** getPresetUpdateDiff response — running compose vs the new release's compose template. */
export type PresetUpdateDiff = { current: string; next: string; newVersion: string; notes: string }

export const isValidPresetVersion = (v: string): boolean => VERSION_RE.test(v.trim())

type ParsedVersion = { nums: [number, number, number]; pre: boolean }

const parseVersion = (v: string): ParsedVersion | null => {
  const m = VERSION_RE.exec(v.trim())
  if (!m) return null
  return {
    nums: [Number(m[1] || 0), Number(m[2] || 0), Number(m[3] || 0)],
    pre: v.includes('-'),
  }
}

/** Validate an untrusted JSON value as a PresetField[] (bundled metadata.json, pasted json). */
export const parsePresetFields = (value: unknown): PresetField[] => {
  if (!Array.isArray(value)) return []
  const fields: PresetField[] = []
  for (const item of value) {
    if (!isPlainObject(item)) continue
    if (typeof item.id !== 'string' || typeof item.name !== 'string') continue
    fields.push(item as PresetField)
  }
  return fields
}

/** A catalog entry as served to clients: the resolved preset without the (heavy) payload files. */
export type CatalogEntry = Omit<ResolvedPreset, 'files'> & { publisherNpub: string }

/** >0 if a is newer, <0 if b is newer, 0 if identical version. A pre-release is older than its release. */
export const comparePresetVersions = (a: string, b: string): number => {
  const pa = parseVersion(a)
  const pb = parseVersion(b)
  if (!pa || !pb) return 0
  for (let i = 0; i < 3; i++) {
    if (pa.nums[i] !== pb.nums[i]) return pa.nums[i] - pb.nums[i]
  }
  if (pa.pre !== pb.pre) return pa.pre ? -1 : 1
  return 0
}

/** Pick the newest release event: highest version; ties broken by created_at. */
export const latestReleaseEvent = (events: NostrEvent[]): NostrEvent | null =>
  events.reduce<NostrEvent | null>((best, ev) => {
    if (!best) return ev
    const cmp = comparePresetVersions(tagValue(ev, 'version') ?? '', tagValue(best, 'version') ?? '')
    if (cmp > 0) return ev
    if (cmp === 0 && ev.created_at > best.created_at) return ev
    return best
  }, null)

/** Badge text for a pending release swap: semver-newer reads as an update; a same-version
 * swap is a republish (nostr events are immutable — fixes ship as new events); a lower
 * head is a publisher rollback. */
export const presetUpdateLabel = (installedVersion: string | null | undefined, newVersion: string): string => {
  if (!installedVersion) return `update → v${newVersion}`
  const cmp = comparePresetVersions(newVersion, installedVersion)
  if (cmp > 0) return `update → v${newVersion}`
  if (cmp === 0) return `republished → v${newVersion}`
  return `rolled back → v${newVersion}`
}

/** Next patch version up from v (e.g. 1.2.3 → 1.2.4). */
export const bumpPatch = (v: string): string => {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v)
  return m ? `${m[1]}.${m[2]}.${Number(m[3]) + 1}` : '1.0.1'
}

/** True when b is a major-version jump from a (1.x → 2.x). Major upgrades are never
 * offered as in-place updates — breaking changes need a fresh deploy. */
export const isMajorBump = (a: string | null | undefined, b: string): boolean => {
  const majorOf = (v: string) => Number(/^(\d+)/.exec(v.trim())?.[1] ?? 0)
  return !!a && majorOf(b) > majorOf(a)
}

/** A full x.y.z version inside an image tag, the part that stays put (`3.12.16-alpine`, `v1.2.3`). */
const PINNED_VERSION_RE = /(^|[^0-9.])\d+\.\d+\.\d+/

/** Every image reference in a compose file: its `image:` lines, as written. */
export const composeImageRefs = (compose: string): string[] =>
  [...compose.matchAll(/^[ \t]*image:[ \t]*["']?([^\s"'#]+)/gm)].map(([, imageRef]) => imageRef)

const isPinnedImage = (imageRef: string): boolean => {
  if (imageRef.includes('${')) return false
  if (imageRef.includes('@sha256:')) return true
  const lastSegment = imageRef.slice(imageRef.lastIndexOf('/') + 1)
  return lastSegment.includes(':') && PINNED_VERSION_RE.test(lastSegment.slice(lastSegment.lastIndexOf(':') + 1))
}

/** A git build of the same source every time: a commit or a version tag. A local context (no URL)
 * is built from the release's own files, so it is fixed as well. The reference sits on the `build:`
 * line, or on the `context:` line of a long-form build. */
const isPinnedBuild = (buildRef: string): boolean => {
  if (buildRef.includes('${')) return false
  if (!/^(https?:|git@|ssh:)/.test(buildRef)) return true
  const pinnedTo = buildRef.split('#')[1]
  return !!pinnedTo && (/^[0-9a-f]{7,40}$/.test(pinnedTo) || PINNED_VERSION_RE.test(pinnedTo))
}

/** The references in a compose that move on their own, so a version wouldn't always mean the
 * same software: an image without a full version tag or a digest (`latest`, `master`, `alpine`,
 * `3.12-alpine`, no tag), a git build not on a commit, and any env placeholder. Publishing
 * refuses these. */
export const unpinnedReferences = (compose: string): string[] => [
  ...composeImageRefs(compose).filter((imageRef) => !isPinnedImage(imageRef)),
  ...[...compose.matchAll(/^[ \t]*(?:build|context):[ \t]*["']?([^\s"']+)/gm)].map(([, buildRef]) => buildRef).filter((buildRef) => !isPinnedBuild(buildRef)),
]

/** What publishing says when a release still has moving references. */
export const unpinnedRefusal = (refs: string[]): string =>
  `pin these to a full version, a digest or a commit, so this version always means the same software: ${refs.join(', ')}`

export const tagValue = (event: NostrEvent, name: string): string | null =>
  event.tags.find((t) => t[0] === name)?.[1] ?? null

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const isValidPresetField = (v: unknown): v is PresetField => {
  if (!isPlainObject(v)) return false
  return typeof v.id === 'string' && v.id.length > 0 && typeof v.name === 'string'
}

/** Validate an untrusted value as a PresetAppPayload (30063 content / custom-meta blob). */
const parseAppPayload = (v: unknown): PresetAppPayload | null => {
  if (!isPlainObject(v)) return null
  // `embedded` is the host's own launch flag — a release must never declare it as a context key
  const isValidContextKey = (k: unknown): k is string => typeof k === 'string' && k !== 'embedded' && /^[a-zA-Z][a-zA-Z0-9]*$/.test(k)
  if (!Array.isArray(v.contextKeys) || v.contextKeys.length === 0 || !v.contextKeys.every(isValidContextKey)) return null
  const grants = v.grants === undefined ? [] : Array.isArray(v.grants) && v.grants.every((g) => (EMBEDDED_APP_GRANTS as readonly string[]).includes(g as string)) ? v.grants as EmbeddedAppGrant[] : null
  if (grants === null) return null
  return { contextKeys: v.contextKeys as string[], ...(grants.length ? { grants } : {}) }
}

/** Validate + parse a 30063 release. Returns null unless the event is a well-formed relaykit release. */
export const parseReleaseEvent = (event: NostrEvent): { payload: PresetReleasePayload; appId: string; version: string } | null => {
  if (event.kind !== PRESET_RELEASE_KIND) return null
  if (!event.tags.some((t) => t[0] === 'f' && t[1] === PRESET_PLATFORM_RELAYKIT)) return null
  const appId = tagValue(event, 'i')
  const version = tagValue(event, 'version')
  const d = tagValue(event, 'd')
  if (!appId || !version || !isValidPresetVersion(version)) return null
  if (d !== `${appId}@${version}`) return null

  let parsed: unknown
  try {
    parsed = JSON.parse(event.content)
  } catch {
    return null
  }
  if (!isPlainObject(parsed)) return null
  const { notes, files, config, internalPort, serviceName, domainConfigKey, extraDomains, app } = parsed
  if (typeof notes !== 'string') return null
  if (!isPlainObject(files) || Object.keys(files).length === 0) return null
  if (typeof files['docker-compose.yml'] !== 'string') return null
  if (!Array.isArray(config) || !config.every(isValidPresetField)) return null
  if (typeof internalPort !== 'number' || !Number.isInteger(internalPort) || internalPort < 1 || internalPort > 65535) return null
  if (typeof serviceName !== 'string' || serviceName.length === 0) return null
  if (domainConfigKey !== undefined && typeof domainConfigKey !== 'string') return null
  const fileMap: Record<string, string> = {}
  for (const [file, text] of Object.entries(files)) {
    if (typeof text !== 'string') return null
    fileMap[file] = text
  }
  let extraDomainList: PresetExtraDomain[] | undefined
  if (extraDomains !== undefined) {
    if (!Array.isArray(extraDomains)) return null
    extraDomainList = []
    for (const d of extraDomains) {
      if (!isPlainObject(d) || typeof d.configKey !== 'string' || typeof d.serviceName !== 'string' || typeof d.internalPort !== 'number') return null
      extraDomainList.push({ configKey: d.configKey, serviceName: d.serviceName, internalPort: d.internalPort })
    }
  }
  const appPayload = app === undefined ? undefined : parseAppPayload(app)
  if (app !== undefined && !appPayload) return null
  // A path-routed app is served on its own port; its compose must route on the entrypoint
  // relaykit assigns there, or its router would land on the dashboard's own origin.
  if (appPayload && !domainConfigKey && !fileMap['docker-compose.yml'].includes(PRESET_APP_ENTRYPOINT_VAR)) return null
  if (JSON.stringify(parsed).length > PRESET_MAX_PAYLOAD_BYTES) return null
  return { payload: { notes, files: fileMap, config, internalPort, serviceName, domainConfigKey, extraDomains: extraDomainList, ...(appPayload ? { app: appPayload } : {}) }, appId, version }
}
/** Validate a 32267 app listing. Returns display fields, or null if malformed. */
export const parseAppEvent = (event: NostrEvent): {
  appId: string
  name: string
  summary: string | null
  icon: string | null
  emoji: string | null
  type: string | null
  /** all `t` tags — an embeddable app carries `t: app` alongside its service type */
  types: string[]
  isApp: boolean
  repository: string | null
  description: string
  currentReleaseId: string | null
} | null => {
  if (event.kind !== PRESET_APP_KIND) return null
  if (!event.tags.some((t) => t[0] === 'f' && t[1] === PRESET_PLATFORM_RELAYKIT)) return null
  const appId = tagValue(event, 'd')
  const name = tagValue(event, 'name')
  if (!appId || !name) return null
  const types = event.tags.filter((t) => t[0] === 't').map((t) => t[1]).filter((t): t is string => typeof t === 'string')
  return {
    appId,
    name,
    summary: tagValue(event, 'summary'),
    icon: tagValue(event, 'icon'),
    emoji: tagValue(event, 'emoji'),
    type: types.find((t) => t !== PRESET_APP_TYPE_TAG) ?? null,
    types,
    isApp: types.includes(PRESET_APP_TYPE_TAG),
    repository: tagValue(event, 'repository'),
    description: event.content,
    currentReleaseId: tagValue(event, 'e'),
  }
}

/** Merge a validated app event + release event into the shape deploy code consumes. */
export const resolvePreset = (app: NostrEvent, release: NostrEvent): ResolvedPreset | null => {
  const appInfo = parseAppEvent(app)
  const releaseInfo = parseReleaseEvent(release)
  if (!appInfo || !releaseInfo || appInfo.appId !== releaseInfo.appId || app.pubkey !== release.pubkey) return null
  return {
    id: appInfo.appId,
    label: appInfo.name,
    description: appInfo.summary ?? undefined,
    readme: appInfo.description || undefined,
    type: appInfo.type ?? undefined,
    serviceName: releaseInfo.payload.serviceName,
    internalPort: releaseInfo.payload.internalPort,
    domainConfigKey: releaseInfo.payload.domainConfigKey,
    extraDomains: releaseInfo.payload.extraDomains,
    requiredConfig: releaseInfo.payload.config,
    repo: appInfo.repository ?? undefined,
    icon: appInfo.emoji ?? appInfo.icon ?? undefined,
    ...(releaseInfo.payload.app ? { app: releaseInfo.payload.app } : {}),
    source: { pubkey: release.pubkey, appId: releaseInfo.appId, version: releaseInfo.version, eventId: release.id },
    notes: releaseInfo.payload.notes,
    files: releaseInfo.payload.files,
  }
}

// ---------- authoring (unsigned templates for NIP-07 signing in the frontend) ----------

export type UnsignedNostrEvent = Omit<NostrEvent, 'id' | 'pubkey' | 'created_at' | 'sig'>

export type PresetAppMeta = {
  name: string
  summary: string
  description: string // markdown
  emoji?: string
  icon?: string // image URL
  type?: string
  /** embeddable app (adds the `t: app` marker tag; release payload must then carry `app`) */
  isApp?: boolean
  repository?: string
}

/** Unsigned 30063 for a release. Caller sets created_at + signs (NIP-07). */
export const buildReleaseTemplate = (appId: string, version: string, payload: PresetReleasePayload): UnsignedNostrEvent => ({
  kind: PRESET_RELEASE_KIND,
  tags: [
    ['d', `${appId}@${version}`],
    ['i', appId],
    ['version', version],
    ['c', PRESET_RELEASE_CHANNEL],
    ['f', PRESET_PLATFORM_RELAYKIT],
    ['f', PRESET_PLATFORM_DOCKER],
  ],
  content: JSON.stringify({
    notes: payload.notes,
    files: payload.files,
    config: payload.config,
    internalPort: payload.internalPort,
    serviceName: payload.serviceName,
    ...(payload.extraDomains ? { extraDomains: payload.extraDomains } : {}),
    ...(payload.domainConfigKey ? { domainConfigKey: payload.domainConfigKey } : {}),
    ...(payload.app ? { app: payload.app } : {}),
  }),
})

/** Unsigned 32267 for the service catalog entry. `currentReleaseId` rides the `e` ext tag (O(1) update checks). */
export const buildAppTemplate = (appId: string, meta: PresetAppMeta, currentReleaseId: string | null, relayHint?: string): UnsignedNostrEvent => ({
  kind: PRESET_APP_KIND,
  tags: [
    ['d', appId],
    ['name', meta.name],
    ['f', PRESET_PLATFORM_RELAYKIT],
    ['f', PRESET_PLATFORM_DOCKER],
    ...(!meta.summary ? [] : [['summary', meta.summary]]),
    ...(!meta.icon ? [] : [['icon', meta.icon]]),
    ...(!meta.emoji ? [] : [['emoji', meta.emoji]]),
    ...(!meta.type ? [] : [['t', meta.type]]),
    ...(meta.isApp ? [['t', PRESET_APP_TYPE_TAG]] : []),
    ...(!meta.repository ? [] : [['repository', meta.repository]]),
    ...(currentReleaseId ? [['e', currentReleaseId, ...(relayHint ? [relayHint] : [])]] : []),
  ],
  content: meta.description,
})
