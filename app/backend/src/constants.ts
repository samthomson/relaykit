
export { SERVICE_TYPE, type ServiceType } from '../../shared/serviceType'

export const DOKPLOY_URL = 'http://dokploy:3000'
export const DEFAULT_PROJECT_NAME = 'relaykit.ungrouped'
export const APPS_PROJECT_NAME = 'relaykit.apps'
export const VERSION_FILE_PATH = '/app/version.json'
export const CHANGELOG_PATH = '/app/CHANGELOG.md'
/** Update channels: moving image tags. master builds move beta; vX.Y.Z releases move stable. */
export const RELAYKIT_UPDATE_CHANNELS = ['stable', 'beta'] as const
export type RelaykitUpdateChannel = (typeof RELAYKIT_UPDATE_CHANNELS)[number]
export const RELAYKIT_UPDATE_CHANNEL_DEFAULT: RelaykitUpdateChannel = 'stable'

/** Reserved block of host ports for path-routed apps — each installed app gets one of its own,
 * so it has its own origin and the browser keeps its storage apart from the dashboard's and from
 * every other app's. traefik publishes the whole block (docker-compose.yml); assigning a port
 * to an app is only a routing label, nothing restarts. */
export const RELAYKIT_APPS_PORT_START = 24500
export const RELAYKIT_APPS_PORT_END = 24563

/** One-shot container that performs `docker compose up` during self-update; must ship the compose plugin. */
export const RELAYKIT_UPDATE_HELPER_IMAGE = 'docker:28-cli'
/** Docker Compose puts this label on every container/volume a compose project owns — the stable
 * key for finding a service's runtime footprint (containers + data volumes) over the Docker socket. */
export const COMPOSE_PROJECT_LABEL = 'com.docker.compose.project'

/** Rolling charts: keep samples from the last N minutes (by timestamp), not a fixed count. */
export const INSIGHTS_HISTORY_WINDOW_MS = 21 * 60 * 1000

export const SERVER_INSIGHTS = {
  diskPath: '/',
  sampleIntervalMs: 5000,
  historyWindowMs: INSIGHTS_HISTORY_WINDOW_MS,
  thresholds: {
    cpu: { warn: 70, critical: 85 },
    memory: { warn: 70, critical: 85 },
    disk: { warn: 70, critical: 85 },
  },
} as const

export const SERVICE_INSIGHTS = {
  historyWindowMs: INSIGHTS_HISTORY_WINDOW_MS,
  thresholds: {
    cpu: { warn: 70, critical: 85 },
    memory: { warn: 70, critical: 85 },
  },
} as const

/** Disk accounting (docker /system/df + statfs) does du walks on the daemon — cache, don't poll. */
export const STORAGE_INSIGHTS_TTL_MS = 5 * 60 * 1000

/** Blossom dashboard summaries fan out per service — cached, never polled. */
export const BLOSSOM_SUMMARY_TTL_MS = 5 * 60 * 1000

/** The explorer's server list reads every compose — cached briefly. */
export const BLOSSOM_SERVICES_TTL_MS = 60 * 1000

/** Relay fan-out for the preset catalog is cached and only re-run on explicit refresh. */
export const PRESET_CATALOG_TTL_MS = 5 * 60 * 1000

/** How long a catalog relay has to finish answering one query. */
export const PRESET_CATALOG_QUERY_TIMEOUT_MS = 10 * 1000

/** A catalog relay that could not be read is asked again this soon; until then the last good catalog stands. */
export const PRESET_CATALOG_RETRY_MS = 30 * 1000
