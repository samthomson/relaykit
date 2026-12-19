/** Dokploy's own state for a compose's latest deployment, lowercased: `running` while one is in
 * progress, `done` or `error` once it ended, `idle` for one that was cancelled or interrupted, and
 * empty for a compose that was never deployed. */
export type DeploymentStatus = 'idle' | 'running' | 'done' | 'error' | ''

/** True once a deployment ended well, so there is something to open. */
export const deploymentFinished = (status: string | null | undefined): boolean => status === 'done'

/** A deployment as the app cards show it. */
export type AppDeploymentState = 'installing' | 'failed' | 'stopped' | 'running'

/** A compose's deployment as a card shows it: in progress, given up (a failure, or one that was
 * cancelled or interrupted), or finished and running or stopped. `queued` is a retry or update
 * relaykit just requested that dokploy has not started: the status is still the previous
 * deployment's until it does. */
export const appDeploymentState = (
  deploymentStatus: string | null | undefined,
  runtimeStatus: string | null | undefined,
  queued = false,
): AppDeploymentState => {
  if (queued || deploymentStatus === 'running' || deploymentStatus === '') return 'installing'
  if (deploymentStatus === 'done') return runtimeStatus === 'stopped' ? 'stopped' : 'running'
  return 'failed'
}
