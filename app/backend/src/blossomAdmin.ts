import { TRPCError } from '@trpc/server'
import { BLOSSOM_SERVICES_TTL_MS, BLOSSOM_SUMMARY_TTL_MS, COMPOSE_PROJECT_LABEL } from './constants'
import { dockerSocketGetJson } from './dockerSocket'
import { dokployFetch, loadCompose, loadComposeAppName, parseServiceEnvVarsString, type DokployProjectSummary } from './dokploy'
import { formatBytesRounded } from '../../shared/format'
import { BLOSSOM_SERVER_TOO_OLD } from '../../shared/blossom'
import type { ServiceFact } from '../../shared/serviceFacts'
import type {
  BlossomBlobDetail,
  BlossomContentPage,
  BlossomContentQuery,
  BlossomInventorySummary,
  BlossomService,
  BlossomServiceSummary,
} from '../../shared/blossom'

/**
 * Proxy to a relaykit-deployed blossom server's admin API (hzrd149/blossom-server,
 * GET/DELETE /admin/api/*). The dashboard basic-auth credentials are the preset config
 * values stored in the service's dokploy compose env. They are resolved here, in the backend,
 * and sent only to the service's own container — this module never returns them, logs them,
 * or puts them in an error. (They remain visible to the owner through the service config
 * editor, which is that feature's concern, not this one's.)
 *
 * The service is reached over the shared docker network (container IP + internal port),
 * not its public domain — the relaykit backend runs in a container where the service's
 * domain may not resolve, and this avoids TLS entirely. That address is internal: it is
 * logged here but never sent to the browser.
 *
 * Responses are passed through unmodified — shapes are the contracts in shared/blossom.ts.
 */

/** Env keys the blossom preset writes at deploy (see its catalog release config schema). */
const DASHBOARD_USER_ENV = 'DASHBOARD_USER'
const DASHBOARD_PASS_ENV = 'DASHBOARD_PASS'
const BLOSSOM_HOST_ENV = 'BLOSSOM_HOST'

/** hzrd149/blossom-server's listen port (preset internalPort). */
const BLOSSOM_INTERNAL_PORT = 3000

/** The external network every relaykit service joins for Traefik routing (docker-compose.yml). */
const SHARED_DOCKER_NETWORK = 'dokploy-network'

interface BlossomAdminConnection {
  /** Internal container address — never surface it in a client-facing message. */
  baseUrl: string
  authorization: string
}

interface DockerContainerSummary {
  State?: string
  NetworkSettings?: { Networks?: Record<string, { IPAddress?: string }> }
}

const serviceContainerIp = async (composeId: string): Promise<string> => {
  const appName = await loadComposeAppName(composeId)
  const filters = encodeURIComponent(JSON.stringify({ label: [`${COMPOSE_PROJECT_LABEL}=${appName}`] }))
  const containers: unknown = await dockerSocketGetJson(`/containers/json?all=0&size=0&filters=${filters}`)
  if (!Array.isArray(containers) || containers.length === 0) {
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'Blossom service is not running — start it and retry.' })
  }
  // Prefer the shared dokploy-network address (relaykit and every preset service are on it);
  // a compose's own project network is not reachable from the relaykit container.
  const addresses: { network: string; ip: string }[] = []
  for (const container of containers as DockerContainerSummary[]) {
    if (container.State !== 'running') continue
    for (const [network, endpoint] of Object.entries(container.NetworkSettings?.Networks ?? {})) {
      const ip = endpoint?.IPAddress?.trim()
      if (ip) addresses.push({ network, ip })
    }
  }
  const shared = addresses.find((a) => a.network === SHARED_DOCKER_NETWORK)
  const any = addresses[0]
  if (!shared && !any) {
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'Blossom service container has no network address.' })
  }
  return (shared ?? any).ip
}

/** That compose is not a relaykit blossom: its env carries no dashboard password. */
class NotABlossomService extends Error {}

const resolveBlossomAdmin = async (composeId: string): Promise<BlossomAdminConnection> => {
  const compose = await loadCompose(composeId)
  const envRow = compose.env
  const env = parseServiceEnvVarsString(typeof envRow === 'string' ? envRow : undefined)
  const user = (env[DASHBOARD_USER_ENV] || 'admin').trim()
  const pass = env[DASHBOARD_PASS_ENV]
  if (!pass) throw new NotABlossomService(composeId)
  return {
    baseUrl: `http://${await serviceContainerIp(composeId)}:${BLOSSOM_INTERNAL_PORT}`,
    authorization: `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`,
  }
}

/** The admin connection for a direct call (list, detail, delete): a non-blossom is a client error. */
const requireBlossomAdmin = async (composeId: string): Promise<BlossomAdminConnection> => {
  try {
    return await resolveBlossomAdmin(composeId)
  } catch (error) {
    if (error instanceof NotABlossomService) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: 'Service is missing DASHBOARD_PASS env — not a relaykit blossom service.',
      })
    }
    throw error
  }
}

/** The server's own error text: admin API errors are JSON {error}. */
const upstreamDetail = async (response: Response): Promise<string> => {
  const text = await response.text()
  try {
    const parsed: unknown = JSON.parse(text)
    if (parsed && typeof parsed === 'object' && 'error' in parsed && typeof parsed.error === 'string') return parsed.error
  } catch { /* non-JSON error body — the raw text is the detail */ }
  return text.substring(0, 300) || response.statusText
}

/**
 * One request to the server's admin API with one error shape: unreachable → 500 without the
 * internal address, 401/404 mapped like the rest of the backend, everything else passed through.
 */
const adminRequest = async <T>(conn: BlossomAdminConnection, path: string, method: 'GET' | 'DELETE' = 'GET'): Promise<T> => {
  let response: Response
  try {
    response = await fetch(`${conn.baseUrl}/admin/api${path}`, {
      method,
      headers: { Authorization: conn.authorization },
      signal: AbortSignal.timeout(15_000),
    })
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e)
    console.error(`blossom admin api unreachable at ${conn.baseUrl}${path}: ${reason}`)
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: `Blossom server unreachable: ${reason}` })
  }

  // Both routes exist on every server the explorer supports (6.5+): a 404 on them means an older server.
  if (response.status === 404 && (path === '/summary' || path.startsWith('/content'))) {
    throw new TRPCError({ code: 'NOT_FOUND', message: BLOSSOM_SERVER_TOO_OLD })
  }
  if (!response.ok) {
    const detail = await upstreamDetail(response)
    const code = response.status === 401 ? 'UNAUTHORIZED'
      : response.status === 404 ? 'NOT_FOUND'
      : 'INTERNAL_SERVER_ERROR'
    const prefix = response.status === 401
      ? 'Blossom server rejected the stored dashboard credentials: '
      : `Blossom server error (${response.status}): `
    throw new TRPCError({ code, message: prefix + detail })
  }

  if (method === 'DELETE') {
    await response.text()
    return undefined as T
  }

  const text = await response.text()
  try {
    // Pass-through proxy: the contract is shared/blossom.ts (mirrors the blossom-server admin contracts).
    return JSON.parse(text) as T
  } catch {
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: `Invalid JSON from blossom server: ${text.substring(0, 100)}` })
  }
}

const contentQueryString = (query: BlossomContentQuery): string => {
  const params = new URLSearchParams()
  if (query.page !== undefined) params.set('page', String(query.page))
  if (query.pageSize !== undefined) params.set('pageSize', String(query.pageSize))
  if (query.q) params.set('q', query.q)
  if (query.owner) params.set('owner', query.owner)
  if (query.sort) params.set('sort', query.sort)
  if (query.dir) params.set('dir', query.dir)
  const encoded = params.toString()
  return encoded ? `?${encoded}` : ''
}

const getBlossomSummary = async (composeId: string): Promise<BlossomInventorySummary> =>
  adminRequest<BlossomInventorySummary>(await resolveBlossomAdmin(composeId), '/summary')

/**
 * Dashboard summaries are a fan-out across services, so they follow the TTL-cache-then-serve
 * pattern: one batched request per services-page load, served from cache inside the window.
 * `fresh` re-reads and re-populates the cache — the explorer uses it after its own
 * uploads/deletes so the numbers it changed show up everywhere immediately.
 */
const summaryCache = new Map<string, { at: number; data: BlossomInventorySummary }>()
/** Services found not to be blossoms, and when that was last checked — skipped until the TTL passes,
 * so asking about every service on the page doesn't become a request per service on every poll. */
const notABlossom = new Map<string, number>()

/** One service's summary, why it can't be read, or nothing at all when it isn't a blossom. */
const readSummary = async (composeId: string, fresh: boolean): Promise<BlossomServiceSummary | undefined> => {
  const cached = fresh ? undefined : summaryCache.get(composeId)
  if (cached && Date.now() - cached.at < BLOSSOM_SUMMARY_TTL_MS) return { summary: cached.data }
  const checkedAt = notABlossom.get(composeId)
  if (checkedAt !== undefined && Date.now() - checkedAt < BLOSSOM_SUMMARY_TTL_MS) return undefined
  try {
    const data = await getBlossomSummary(composeId)
    summaryCache.set(composeId, { at: Date.now(), data })
    return { summary: data }
  } catch (error) {
    if (error instanceof NotABlossomService) {
      notABlossom.set(composeId, Date.now())
      return undefined
    }
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

type SummaryEntry = readonly [string, BlossomServiceSummary]

/** Batched summaries in one call; a blossom that can't be read reports why instead of failing the batch. */
export const getBlossomSummaries = async (composeIds: string[], fresh: boolean): Promise<Record<string, BlossomServiceSummary>> => {
  const entries = await Promise.all(
    [...new Set(composeIds)].map(async (composeId): Promise<SummaryEntry | undefined> => {
      const summary = await readSummary(composeId, fresh)
      return summary ? [composeId, summary] : undefined
    }),
  )
  return Object.fromEntries(entries.filter((entry): entry is SummaryEntry => entry !== undefined))
}

const blossomFact = (result: BlossomServiceSummary): ServiceFact =>
  'summary' in result
    ? {
        kind: 'metric',
        label: `Files stored on this blossom: ${result.summary.blobCount} (${formatBytesRounded(result.summary.totalSize)})`,
        value: `${result.summary.blobCount} files · ${formatBytesRounded(result.summary.totalSize)}`,
      }
    : result.error === BLOSSOM_SERVER_TOO_OLD
      ? { kind: 'unavailable', label: 'files', text: 'server needs an update', reason: result.error }
      : { kind: 'unavailable', label: 'files', reason: result.error }

/** Card facts for whichever of `composeIds` are blossoms; every other service gets no entry. */
export const getBlossomFacts = async (composeIds: string[]): Promise<Record<string, ServiceFact[]>> =>
  Object.fromEntries(
    Object.entries(await getBlossomSummaries(composeIds, false)).map(([composeId, result]) => [composeId, [blossomFact(result)]]),
  )

/** Drop cached knowledge of deleted services so nothing reads them as still present. */
export const evictBlossomCaches = (composeIds: string[]): void => {
  for (const composeId of composeIds) {
    summaryCache.delete(composeId)
    notABlossom.delete(composeId)
  }
  blossomServicesCache = null
}

/**
 * Every relaykit-deployed blossom, for the explorer's server picker. A service counts as one
 * when its env carries the dashboard credentials and domain the admin path needs.
 */
let blossomServicesCache: { at: number; data: BlossomService[] } | null = null

const blossomServiceOf = async (composeId: string): Promise<BlossomService | null> => {
  const compose = await loadCompose(composeId).catch((error: unknown) => {
    // A compose that cannot be loaded is not listed; say why rather than fail the whole picker.
    console.error(`blossom services: could not load compose ${composeId}:`, error instanceof Error ? error.message : error)
    return null
  })
  if (!compose) return null
  const envRow = compose.env
  const env = parseServiceEnvVarsString(typeof envRow === 'string' ? envRow : undefined)
  const host = env[BLOSSOM_HOST_ENV]?.trim()
  if (!host || !env[DASHBOARD_PASS_ENV]) return null
  return { composeId, url: `https://${host}` }
}

export const listBlossomServices = async (): Promise<BlossomService[]> => {
  if (blossomServicesCache && Date.now() - blossomServicesCache.at < BLOSSOM_SERVICES_TTL_MS) {
    return blossomServicesCache.data
  }
  const composeIds: string[] = []
  const projects: DokployProjectSummary[] = await dokployFetch('/api/project.all')
  for (const project of projects) {
    for (const environment of project.environments ?? []) {
      for (const compose of environment.compose ?? []) {
        if (compose.composeId) composeIds.push(compose.composeId)
      }
    }
  }
  const services = (await Promise.all(composeIds.map(blossomServiceOf))).filter(
    (service): service is BlossomService => service !== null,
  )
  blossomServicesCache = { at: Date.now(), data: services }
  return services
}

export const getBlossomContent = async (composeId: string, query: BlossomContentQuery): Promise<BlossomContentPage> =>
  adminRequest<BlossomContentPage>(await requireBlossomAdmin(composeId), `/content${contentQueryString(query)}`)

export const getBlossomBlobDetail = async (composeId: string, sha256: string): Promise<BlossomBlobDetail> =>
  adminRequest<BlossomBlobDetail>(await requireBlossomAdmin(composeId), `/blobs/${sha256}`)

export const deleteBlossomBlob = async (composeId: string, sha256: string): Promise<void> => {
  await adminRequest<void>(await requireBlossomAdmin(composeId), `/blobs/${sha256}`, 'DELETE')
}
