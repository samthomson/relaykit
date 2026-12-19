import { latestDeployment } from './dokploy'
import { dockerSocketRemoveImage } from './dockerSocket'

/** Remove the images nothing runs on any more. Docker keeps an image while any container, stopped
 * or not, is built from it, so a second install of the same image keeps it too. */
export const removeUnusedImages = async (imageRefs: string[]): Promise<string[]> => {
  const removed: string[] = []
  for (const imageRef of new Set(imageRefs)) {
    // what an env placeholder resolves to isn't known here
    if (imageRef.includes('${')) continue
    if (await dockerSocketRemoveImage(imageRef)) removed.push(imageRef)
  }
  return removed
}

const DEPLOY_POLL_MS = 3000
const DEPLOY_POLL_MAX = 200

/** Remove the images an update replaced once its own deployment has ended: until dokploy has
 * swapped the old container, they're still in use. That deployment's row appears only when the
 * queued job starts, so wait for a row other than `previousDeploymentId`, then for it to end.
 * Gives up if it never does. */
export const removeReplacedImagesAfterDeploy = async (composeId: string, previousDeploymentId: string | null, imageRefs: string[]): Promise<void> => {
  for (let poll = 0; poll < DEPLOY_POLL_MAX; poll++) {
    await new Promise((resolve) => setTimeout(resolve, DEPLOY_POLL_MS))
    const deployment = await latestDeployment(composeId)
    if (!deployment || deployment.deploymentId === previousDeploymentId || deployment.status === 'running' || deployment.status === 'idle') continue
    await removeUnusedImages(imageRefs)
    return
  }
  console.error(`images of the replaced version kept: the deployment of ${composeId} never ended`)
}
