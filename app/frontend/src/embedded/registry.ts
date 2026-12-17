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
  /** the installed release's version; absent when this is only a dev-server launch */
  version?: string | null
  publisherNpub?: string
  /**
   * Where the installed app is served from: `https://<domain>` when the app's compose registered
   * a domain (notif-hub), or the apps origin (see `appsOrigin`) for path-routed apps
   * (explorers, hello-world), served at `basePath` (`/apps/<id>`).
   */
  origin?: string
  basePath?: string
}

/**
 * An installed app lives on its own port of the instance host (dev included: https://localhost),
 * always https — a different origin from the dashboard, so the browser itself keeps an app away
 * from the dashboard's storage and session. Nothing an app has to cooperate with.
 */
export const appsOrigin = (port: number): string => `https://${window.location.hostname}:${port}`

/**
 * An app being worked on in this repo runs its own vite dev server. That is the only thing an
 * installed app never uses: "open dev server" starts it, so you iterate locally against real
 * relaykit context before publishing. 2517x mirrors vite's 517x defaults but sits far from the
 * ports other dev servers on the machine take.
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
 * Launch URL for an app: where it is installed (its own port), or its dev server when it is only
 * being worked on — with the query string built from exactly the context keys its release
 * declared, so the app only ever receives what it asked for.
 */
/** Where an app lives: its installed address (its own port), or its dev server when it is only being worked on. */
export const appAddress = (app: LaunchableApp): string =>
  app.origin ? `${app.origin.replace(/\/$/, '')}${app.basePath ?? ''}` : `${appDevOrigin(app.id)}`

export const buildAppSrc = (app: LaunchableApp, ctx: Record<string, string | undefined>): string => {
  const base = appAddress(app)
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
