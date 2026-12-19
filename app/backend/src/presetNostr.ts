/**
 * Nostr preset catalog — NIP-82 profile consumer (docs/preset-events.md).
 *
 * Fetches kind 32267 app listings + 30063 releases from the catalog relays
 * (defaults ∪ the instance's local relay setting), verifies signatures, strictly
 * validates shapes, and resolves them into deployable presets. Relay fan-out
 * is cached (TTL) and only re-run on explicit refresh — never polled.
 */
import { verifyEvent } from 'nostr-tools/pure'
import { nip19 } from 'nostr-tools'
import { pool, relayEvents, verifiedEvents } from './nostr'
import { getRelaykitSettings } from './settings'
import { PRESET_CATALOG_QUERY_TIMEOUT_MS, PRESET_CATALOG_RETRY_MS, PRESET_CATALOG_TTL_MS } from './constants'
import {
  PRESET_APP_KIND,
  PRESET_RELEASE_KIND,
  PRESET_PLATFORM_RELAYKIT,
  parseAppEvent,
  parseReleaseEvent,
  resolvePreset,
  latestReleaseEvent,
  tagValue,
  type NostrEvent,
  type ResolvedPreset,
} from '../../shared/preset-events'

export type CatalogPreset = ResolvedPreset & { publisherNpub: string }

type CatalogCache = {
  fetchedAt: number
  presets: CatalogPreset[]
  appEvents: Map<string, NostrEvent> // `${pubkey}:${appId}` -> newest valid 32267
  releaseEvents: Map<string, NostrEvent> // event id -> verified release
}

let cache: CatalogCache | null = null
/** The fetch under way, shared by every caller that arrives before it ends: one relay round-trip for all of them. */
let fetching: Promise<CatalogCache> | null = null

export const getCatalogRelays = async (): Promise<string[]> =>
  getRelaykitSettings().catalogRelays.filter((url) => /^wss?:\/\//.test(url))


/** Drop the cached catalog so a relay-list change takes effect on the next fetch. */
export const resetCatalogCache = (): void => {
  cache = null
}


/** The catalog as the relays hold it right now. Every catalog relay has to answer in full: one that can't
 * be reached or stops half-way fails the fetch instead of shrinking the catalog. */
const fetchCatalog = async (): Promise<CatalogCache> => {
  const relays = await getCatalogRelays()
  const perRelay = await Promise.all(
    relays.map((url) =>
      Promise.all([
        relayEvents(url, { kinds: [PRESET_APP_KIND], '#f': [PRESET_PLATFORM_RELAYKIT] }, PRESET_CATALOG_QUERY_TIMEOUT_MS),
        relayEvents(url, { kinds: [PRESET_RELEASE_KIND], '#f': [PRESET_PLATFORM_RELAYKIT] }, PRESET_CATALOG_QUERY_TIMEOUT_MS),
      ]),
    ),
  )
  const rawApps = verifiedEvents(perRelay.flatMap(([apps]) => apps))
  const rawReleases = verifiedEvents(perRelay.flatMap(([, releases]) => releases))

  const appEvents = new Map<string, NostrEvent>()
  for (const ev of rawApps) {
    const info = parseAppEvent(ev)
    if (!info) continue
    const key = `${ev.pubkey}:${info.appId}`
    const existing = appEvents.get(key)
    if (!existing || ev.created_at >= existing.created_at) appEvents.set(key, ev)
  }

  // group valid releases by (pubkey, appId), keep the latest of each group
  const latestByApp = new Map<string, NostrEvent>()
  const releaseEvents = new Map<string, NostrEvent>()
  for (const ev of rawReleases) {
    const info = parseReleaseEvent(ev)
    if (!info) continue
    releaseEvents.set(ev.id, ev)
    const key = `${ev.pubkey}:${info.appId}`
    const current = latestByApp.get(key)
    if (!current) {
      latestByApp.set(key, ev)
    } else {
      const winner = latestReleaseEvent([current, ev])
      if (winner === ev) latestByApp.set(key, ev)
    }
  }

  const presets: CatalogPreset[] = []
  for (const [key, release] of latestByApp) {
    const app = appEvents.get(key)
    if (!app) continue // releases without a listing are not catalogable
    const resolved = resolvePreset(app, release)
    if (!resolved) continue
    presets.push({ ...resolved, publisherNpub: nip19.npubEncode(release.pubkey) })
  }

  return { fetchedAt: Date.now(), presets, appEvents, releaseEvents }
}

export const getNostrCatalog = async (force = false): Promise<CatalogCache> => {
  if (!force && cache && Date.now() - cache.fetchedAt < PRESET_CATALOG_TTL_MS) return cache
  if (!fetching) {
    fetching = fetchCatalog().finally(() => {
      fetching = null
    })
  }
  try {
    cache = await fetching
    return cache
  } catch (error) {
    // to a refresh the failure is the answer; otherwise the last good catalog stands, and is asked for again shortly
    if (force || !cache) throw error
    console.warn(`catalog relays unreachable, keeping the one fetched at ${new Date(cache.fetchedAt).toISOString()}: ${error instanceof Error ? error.message : String(error)}`)
    cache.fetchedAt = Date.now() - PRESET_CATALOG_TTL_MS + PRESET_CATALOG_RETRY_MS
    return cache
  }
}

/** All verified releases of one service — version list UI + update fallback. */
export const getReleasesFor = async (pubkey: string, appId: string): Promise<NostrEvent[]> => {
  const relays = await getCatalogRelays()
  const events = verifiedEvents(
    await pool.querySync(relays, { kinds: [PRESET_RELEASE_KIND], authors: [pubkey], '#i': [appId] })
  )
  for (const ev of events) {
    if (parseReleaseEvent(ev)) cache?.releaseEvents.set(ev.id, ev)
  }
  return events.filter((ev) => !!parseReleaseEvent(ev))
}

export type PresetUpdate = {
  hasUpdate: boolean
  currentEventId: string
  newEventId: string | null
  newVersion: string | null
  notes: string | null
}

/**
 * Update check for an installed service: fetch the 32267 (O(1) `e` pointer),
 * fall back to enumerating releases. Compares event ids, so a republished
 * same-version release is still detected.
 */
const UPDATE_CHECK_TTL_MS = 60 * 1000
const updateCheckCache = new Map<string, { at: number; result: PresetUpdate }>()

export const checkForUpdate = async (pubkey: string, appId: string, currentEventId: string): Promise<PresetUpdate> => {
  const key = `${pubkey}:${appId}:${currentEventId}`
  const memo = updateCheckCache.get(key)
  if (memo && Date.now() - memo.at < UPDATE_CHECK_TTL_MS) return memo.result
  const result = await checkForUpdateUncached(pubkey, appId, currentEventId)
  updateCheckCache.set(key, { at: Date.now(), result })
  return result
}

const checkForUpdateUncached = async (pubkey: string, appId: string, currentEventId: string): Promise<PresetUpdate> => {
  const relays = await getCatalogRelays()
  const apps = verifiedEvents(
    await pool.querySync(relays, { kinds: [PRESET_APP_KIND], authors: [pubkey], '#d': [appId] })
  )
  const newestApp = apps.find((ev) => !!parseAppEvent(ev) && (tagValue(ev, 'd') === appId))
  const pointer = newestApp ? tagValue(newestApp, 'e') : null

  let candidate: NostrEvent | null = null
  if (pointer && pointer !== currentEventId) {
    const fetched = await pool.get(relays, { ids: [pointer] })
    const ev = fetched ? (fetched as NostrEvent) : null
    candidate = ev && verifyEvent(ev) && parseReleaseEvent(ev) && ev.pubkey === pubkey ? ev : null
  }
  if (!candidate) {
    const releases = await getReleasesFor(pubkey, appId)
    const latest = latestReleaseEvent(releases)
    if (latest && latest.id !== currentEventId) candidate = latest
  }
  if (!candidate) {
    return { hasUpdate: false, currentEventId, newEventId: null, newVersion: null, notes: null }
  }
  const info = parseReleaseEvent(candidate)!
  return {
    hasUpdate: true,
    currentEventId,
    newEventId: candidate.id,
    newVersion: info.version,
    notes: info.payload.notes,
  }
}

/** Verified release event by id (fetched if not cached) — used for the pre-update compose diff. */
export const getReleaseEventById = async (eventId: string): Promise<NostrEvent | null> => {
  const cached = cache?.releaseEvents.get(eventId)
  if (cached) return cached
  const relays = await getCatalogRelays()
  const fetched = (await pool.get(relays, { ids: [eventId] })) as NostrEvent | null
  if (!fetched || !verifyEvent(fetched) || !parseReleaseEvent(fetched)) return null
  cache?.releaseEvents.set(eventId, fetched)
  return fetched
}

/** Cached release payload lookup for services installed from nostr (deployed-preset resolution). */
export const getCachedReleasePayload = (eventId: string) => {
  const ev = cache?.releaseEvents.get(eventId)
  return ev ? parseReleaseEvent(ev) : null
}

/** Resolve an install source (pubkey + appId + pinned eventId) to the exact release + its
 * listing. Null if the release is unavailable or doesn't match the source. */
export const resolveCatalogPreset = async (source: {
  pubkey: string
  appId: string
  eventId: string
}): Promise<ResolvedPreset | null> => {
  const release = await getReleaseEventById(source.eventId)
  if (!release || release.pubkey !== source.pubkey) return null
  const { appEvents } = await getNostrCatalog()
  const app = appEvents.get(`${source.pubkey}:${source.appId}`)
  const resolved = app ? resolvePreset(app, release) : null
  return resolved && resolved.source.eventId === source.eventId ? resolved : null
}
