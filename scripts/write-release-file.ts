/**
 * The unsigned nostr release for one app version, written from the app's own files: `app/apps/<id>/preset.json`
 * (everything the event carries: the compose, the config fields, the catalog listing), its `package.json` (the
 * version) and its `CHANGELOG.md` (the notes). CI runs this
 * for every app version it just built, writing into a checkout of the `releases` branch, where the publish page
 * (docs/publish) reads it for the publisher to sign. Those files are build output, like the images, so they
 * never go into master. Nothing here signs, so no key is ever needed in CI.
 *
 *   npx tsx scripts/write-release-file.ts blossom-explorer --check           # validate only
 *   npx tsx scripts/write-release-file.ts blossom-explorer --out <dir>       # validate, then write into <dir>
 *
 * The compose pins its image to `{{VERSION}}`, filled in from package.json: an image tag can never disagree
 * with the release version.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildAppTemplate,
  buildReleaseTemplate,
  isValidPresetVersion,
  parseAppEvent,
  parseReleaseEvent,
  unpinnedReferences,
  type PresetAppMeta,
  type PresetReleasePayload,
} from '../app/shared/preset-events'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const fail = (message: string): never => { console.error(`error: ${message}`); process.exit(1) }

const NOTES_PLACEHOLDER = '(write what changed)'

/** The changelog's entry for one version: the text under `## <version>` up to the next heading. */
export const releaseNotes = (appId: string, version: string): string => {
  const changelog = readFileSync(join(repoRoot, 'app', 'apps', appId, 'CHANGELOG.md'), 'utf8')
  const match = new RegExp(`^## ${version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm').exec(changelog)
  const notes = match?.[1]?.trim() ?? ''
  if (!notes) fail(`${appId}: app/apps/${appId}/CHANGELOG.md has no entry for ${version} (a "## ${version}" heading with the notes under it)`)
  if (notes.includes(NOTES_PLACEHOLDER)) fail(`${appId}: the ${version} changelog entry still says "${NOTES_PLACEHOLDER}"`)
  return notes
}

/** Everything the release event carries, checked: version, notes, pins, and that relaykit's parsers accept it. */
export const buildRelease = (appId: string) => {
  const appDir = join(repoRoot, 'app', 'apps', appId)
  const presetPath = join(appDir, 'preset.json')
  if (!existsSync(presetPath)) fail(`${appId}: no preset.json next to its code, so there is nothing to publish`)
  const preset = JSON.parse(readFileSync(presetPath, 'utf8'))
  const version: string = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8')).version
  if (!isValidPresetVersion(version)) fail(`${appId}: package.json version "${version}" is not X.Y.Z`)

  const template = String(preset.compose ?? '')
  if (!template.includes('{{VERSION}}')) fail(`${appId}: the compose in preset.json does not pin its image to {{VERSION}}`)
  const compose = template.replaceAll('{{VERSION}}', version)
  const unpinned = unpinnedReferences(compose)
  if (unpinned.length > 0) fail(`${appId}: ${unpinned.join(', ')} move on their own; pin them to a full version or a digest`)

  const fields = preset.release ?? {}
  const payload: PresetReleasePayload = {
    notes: releaseNotes(appId, version),
    files: { 'docker-compose.yml': compose },
    config: fields.config ?? [],
    internalPort: fields.internalPort,
    serviceName: fields.serviceName,
    ...(fields.domainConfigKey ? { domainConfigKey: fields.domainConfigKey } : {}),
    ...(fields.extraDomains ? { extraDomains: fields.extraDomains } : {}),
    ...(fields.app ? { app: fields.app } : {}),
  }
  const release = buildReleaseTemplate(appId, version, payload)
  const listingMeta: PresetAppMeta = { isApp: true, ...(preset.listing ?? {}) }
  // the listing points at the release event's id, which only exists once the release is signed
  const listing = buildAppTemplate(appId, listingMeta, '{{RELEASE_ID}}')

  // relaykit must be able to read back what is about to be signed
  const asSigned = (event: { kind: number; tags: string[][]; content: string }) => ({ ...event, id: '0'.repeat(64), pubkey: '0'.repeat(64), sig: '0'.repeat(128), created_at: 0 })
  if (!parseReleaseEvent(asSigned(release) as never)) fail(`${appId}: relaykit would not accept this release event`)
  if (!parseAppEvent(asSigned(listing) as never)) fail(`${appId}: relaykit would not accept this listing event`)

  return { appId, version, notes: payload.notes, compose, release, listing }
}

const main = (): void => {
  const appId = process.argv[2] ?? fail('usage: write-release-file.ts <app-id> [--check]')
  const checkOnly = process.argv.includes('--check')
  const outAt = process.argv.indexOf('--out')
  const outDir = outAt >= 0 ? (process.argv[outAt + 1] ?? fail('--out needs a directory')) : join(repoRoot, 'docs', 'publish', 'releases')
  const built = buildRelease(appId)
  if (checkOnly) { console.log(`${appId} ${built.version}: ok`); return }

  const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim()
  const file = join(outDir, appId, `${built.version}.json`)
  mkdirSync(dirname(file), { recursive: true })
  const writtenAt = new Date().toISOString()
  writeFileSync(file, `${JSON.stringify({ app: appId, version: built.version, image: `ghcr.io/samthomson/relaykit-app-${appId}:${built.version}`, notes: built.notes, commit, writtenAt, release: built.release, listing: built.listing }, null, 2)}\n`)

  const indexPath = join(outDir, 'index.json')
  const index: { app: string; version: string; at: string }[] = existsSync(indexPath) ? JSON.parse(readFileSync(indexPath, 'utf8')) : []
  if (!index.some((entry) => entry.app === appId && entry.version === built.version)) {
    index.unshift({ app: appId, version: built.version, at: writtenAt })
    writeFileSync(indexPath, `${JSON.stringify(index, null, 2)}\n`)
  }
  console.log(`wrote ${appId}/${built.version}.json`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
