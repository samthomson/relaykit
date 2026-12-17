import { EMBEDDED_APP_GRANTS, type EmbeddedAppGrant } from '../../../shared/embeddedBridge'

/**
 * What an embedded app may ask the dashboard to sign with the user's key: the policy vets the request
 * and returns the exact event to sign, or why it refuses.
 */
export type SignPolicy = (event: unknown) => { refusal: string } | { template: { kind: number; content: string; tags: string[][]; created_at: number } }

/** One app from the catalog (or a dev override), resolved to everything the launcher needs. */
export type LaunchableApp = {
  id: string
  label: string
  /** service type taxonomy — drives the loader cube colour */
  serviceType?: string | null
  /** context keys the app's release declared; relaykit fills them from its own knowledge */
  contextKeys: string[]
  grants: EmbeddedAppGrant[]
  /**
   * Where the installed app is served from: `https://<domain>` when the app's compose registered
   * a domain (notif-hub), or the apps origin (see `appsOrigin`) for path-routed apps
   * (explorers, hello-world), served at `basePath` (`/apps/<id>`).
   */
  origin?: string
  basePath?: string
}

/**
 * Path-routed apps live on a second port of the instance host — same certificate, but a
 * different origin from the dashboard, so the browser itself keeps an app away from the
 * dashboard's storage and session. Nothing an app has to cooperate with.
 */
export const appsOrigin = (port: number): string => `${window.location.protocol}//${window.location.hostname}:${port}`

/**
 * Apps being developed in this repo run their own vite dev server; in dev those win over the
 * deployed origin so you iterate locally against real relaykit context. 2517x mirrors vite's
 * 517x defaults but sits far from the ports other dev servers on the machine take.
 */
const DEV_APP_PORTS: Record<string, number> = {
  'relay-explorer': 25174,
  'blossom-explorer': 25175,
  'nsite-explorer': 25176,
  'hello-world': 25177,
  'grasp-explorer': 25178,
}

const isDev = ((import.meta as unknown) as { env?: { DEV?: boolean } }).env?.DEV ?? false

export const appDevOrigin = (appId: string): string | null => {
  const port = DEV_APP_PORTS[appId]
  if (!isDev || !port) return null
  return `http://localhost:${port}/apps/${appId}`
}

/**
 * Launch URL for an app: its deployed origin (or dev server), with the query string built from
 * exactly the context keys its release declared — the app only ever receives what it asked for.
 */
export const buildAppSrc = (app: LaunchableApp, ctx: Record<string, string | undefined>): string => {
  const base = appDevOrigin(app.id) ?? `${(app.origin ?? '').replace(/\/$/, '')}${app.basePath ?? ''}`
  const params: Record<string, string | undefined> = { embedded: '1' }
  for (const key of app.contextKeys) params[key] = ctx[key]
  const pairs = Object.entries(params).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(v as string)}`)
  return pairs.length ? `${base}/?${pairs.join('&')}` : `${base}/`
}

/** Grants from an untrusted release payload, narrowed to the closed vocabulary. */
export const parseGrants = (value: unknown): EmbeddedAppGrant[] => {
  if (!Array.isArray(value)) return []
  return value.filter((g): g is EmbeddedAppGrant => (EMBEDDED_APP_GRANTS as readonly string[]).includes(g as string))
}
