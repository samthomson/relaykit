import { TRPCError } from '@trpc/server'
import { getBootstrapKey } from './db'
import { DOKPLOY_URL } from './constants'

/**
 * Dokploy API access + service env parsing. Extracted from trpc.ts so feature modules
 * (blossomAdmin, ...) can read compose state without importing the router.
 */

const diagnoseDokployAuthFailure = async (): Promise<{
  likelyInfraIssue: boolean
  detail: string
}> => {
  try {
    const res = await fetch(`${DOKPLOY_URL}/api/auth/session`, {
      method: 'GET',
      signal: AbortSignal.timeout(5000),
    })
    if (res.status >= 500) {
      return {
        likelyInfraIssue: true,
        detail: `Dokploy auth/session endpoint returned ${res.status}.`,
      }
    }
    return {
      likelyInfraIssue: false,
      detail: `Dokploy auth/session endpoint returned ${res.status}.`,
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return {
      likelyInfraIssue: true,
      detail: `Dokploy auth/session probe failed: ${message || 'unknown error'}.`,
    }
  }
}

export const dokployFetch = async (endpoint: string, options: RequestInit = {}) => {
  const url = `${DOKPLOY_URL}${endpoint}`
  const key = await getBootstrapKey()
  if (!key) {
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: 'RelayKit is not configured. Run the install/setup script (see README).',
    })
  }

  const response = await fetch(url, {
    ...options,
    headers: {
      'x-api-key': key,
      'Content-Type': 'application/json',
      ...options.headers,
    },
  })

  const text = await response.text()

  if (!response.ok) {
    console.error(`Dokploy API error on ${endpoint}:`, {
      status: response.status,
      statusText: response.statusText,
      body: text.substring(0, 500)
    })
    if (response.status === 401) {
      const diag = await diagnoseDokployAuthFailure()
      if (diag.likelyInfraIssue) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message:
            `Dokploy rejected the API key, but Dokploy auth appears unhealthy right now (${diag.detail}) ` +
            `This often indicates Dokploy internal DB connectivity issues, not just an invalid key.`,
        })
      }
      throw new TRPCError({
        code: 'UNAUTHORIZED',
        message: 'Dokploy API key was rejected (401). Key may be invalid/revoked. Update the bootstrap key (see README).',
      })
    }
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Dokploy API error (${response.status}): ${text.substring(0, 200)}`,
    })
  }

  try {
    return JSON.parse(text)
  } catch (e) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Invalid JSON from Dokploy: ${text.substring(0, 100)}`,
    })
  }
}

/** A compose's newest deployment row (dokploy lists them newest first). Dokploy writes it when the
 * queued deployment starts — until then the compose's own status is still the previous one's. */
export const latestDeployment = async (composeId: string): Promise<{ deploymentId: string; status: string } | null> => {
  const deployments = (await dokployFetch(`/api/deployment.allByCompose?composeId=${composeId}`)) as { deploymentId: string; status?: string | null }[]
  const latest = deployments[0]
  return latest ? { deploymentId: latest.deploymentId, status: String(latest.status || '').toLowerCase() } : null
}

/**
 * Why a compose's latest deployment gave up: the end of its log without the image pull progress.
 * Dokploy keeps deployment logs as files; this endpoint is the only way to read them.
 */
export const readLatestDeploymentError = async (composeId: string): Promise<string | null> => {
  const latest = await latestDeployment(composeId)
  if (!latest) return null
  const log = String(await dokployFetch(`/api/deployment.readLogs?deploymentId=${latest.deploymentId}`))
  const lines = log
    .split('\n')
    .map((line) => line.replace(/^[0-9a-f]{12}\s+/, '').trimEnd())
    // no image pull progress, and none of dokploy's deployment banner or bookkeeping
    .filter(
      (line) =>
        line &&
        !/^(\s*Image\s+\S+\s+(Pulling|Pulled|Waiting)\b|Downloading|Extracting|Pulling fs layer|Verifying Checksum|Download complete|Pull complete|Waiting\b|║|╔|╚|Initializing deployment$|File '.*' created:|Error occurred ❌)/.test(line),
    )
  return lines.slice(-8).join('\n') || null
}

export const parseServiceEnvVarsString = (env: string | undefined): Record<string, string> => {
  const out: Record<string, string> = {}
  if (!env) return out
  env.split('\n').forEach((line: string) => {
    const [key, ...values] = line.split('=')
    if (key && values.length > 0) {
      out[key.trim()] = values.join('=').trim()
    }
  })
  return out
}

/** The slice of a Dokploy project row that relaykit reads (environments → composes). */
export interface DokployProjectSummary {
  environments?: { compose?: { composeId?: string }[] }[]
}

export const stringifyEnvVars = (envVars: Record<string, string>): string =>
  Object.entries(envVars)
    .map(([k, v]) => `${k}=${v}`)
    .join('\n')

// appName (e.g. nostr-rs-relay-iot2ij) is stable for a compose's lifetime — it only changes on
// delete + redeploy, which allocates a new composeId anyway. Resolving it costs a Dokploy HTTP
// round-trip per service, so callers with repeated lookups cache it.
const composeAppNameCache = new Map<string, { appName: string; at: number }>()
const COMPOSE_APP_NAME_TTL_MS = 10 * 60 * 1000

export const loadCompose = async (composeId: string): Promise<Record<string, unknown>> => {
  const compose: unknown = await dokployFetch(`/api/compose.one?composeId=${encodeURIComponent(composeId)}`)
  if (!compose || typeof compose !== 'object') {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Could not load this service from Dokploy.' })
  }
  return compose as Record<string, unknown> // dokploy API row; fields read individually below
}

/** The runtime name of a compose's project: what its containers and volumes are labelled with. */
export const composeAppNameOf = (compose: Record<string, unknown>): string => {
  const appName = String(compose.appName || '').trim()
  if (!appName) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: 'Could not resolve runtime app name for this service.',
    })
  }
  return appName
}

export const loadComposeAppName = async (composeId: string): Promise<string> => {
  const cached = composeAppNameCache.get(composeId)
  if (cached && Date.now() - cached.at < COMPOSE_APP_NAME_TTL_MS) return cached.appName
  const appName = composeAppNameOf(await loadCompose(composeId))
  composeAppNameCache.set(composeId, { appName, at: Date.now() })
  return appName
}

/** Prime the appName cache without a lookup (used by fan-out warmers in trpc.ts). */
export const primeComposeAppName = (composeId: string, appName: string): void => {
  composeAppNameCache.set(composeId, { appName, at: Date.now() })
}

/** Whether the appName for a composeId is already cached. */
export const hasComposeAppName = (composeId: string): boolean => composeAppNameCache.has(composeId)

/** Drop cached appNames for deleted composes. */
export const evictComposeAppNames = (composeIds: string[]): void => {
  for (const composeId of composeIds) composeAppNameCache.delete(composeId)
}

/** Snapshot of cached composeId → appName (for joins that must not fan out). */
export const getComposeAppNameMap = (): Map<string, string> => {
  const out = new Map<string, string>()
  for (const [composeId, cached] of composeAppNameCache) out.set(composeId, cached.appName)
  return out
}
