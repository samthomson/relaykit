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

export const loadComposeAppName = async (composeId: string): Promise<string> => {
  const cached = composeAppNameCache.get(composeId)
  if (cached && Date.now() - cached.at < COMPOSE_APP_NAME_TTL_MS) return cached.appName
  const compose = await loadCompose(composeId)
  const appName = String(compose.appName || '').trim()
  if (!appName) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: 'Could not resolve runtime app name for this service.',
    })
  }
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
