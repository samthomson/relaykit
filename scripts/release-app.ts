/**
 * Start an app release: bump its version and open its changelog entry, then check that CI will be able to write
 * the release. Nothing is committed: read the diff, then commit and push. CI builds the image, writes the
 * unsigned release, and it waits on the publish page for the publisher's signature.
 *
 *   npx tsx scripts/release-app.ts blossom-explorer patch
 *   npx tsx scripts/release-app.ts blossom-explorer minor --notes "what changed, for the people updating"
 *
 * Without --notes the changelog entry gets a placeholder; CI refuses to build a release whose notes are still
 * the placeholder.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isValidPresetVersion } from '../app/shared/preset-events'
import { buildRelease } from './write-release-file.ts'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const fail = (message: string): never => { console.error(`error: ${message}`); process.exit(1) }

const BUMPS = ['patch', 'minor', 'major'] as const
const NOTES_PLACEHOLDER = '(write what changed)'

const bumpVersion = (version: string, bump: (typeof BUMPS)[number]): string => {
  const parts = version.split('.').map(Number)
  const at = ['major', 'minor', 'patch'].indexOf(bump)
  return parts.map((part, index) => (index < at ? part : index === at ? part + 1 : 0)).join('.')
}

const main = (): void => {
  const appId = process.argv[2] ?? fail('usage: release-app.ts <app-id> <patch|minor|major> [--notes "…"]')
  const bump = process.argv[3] as (typeof BUMPS)[number]
  if (!BUMPS.includes(bump)) fail(`the bump must be one of ${BUMPS.join(', ')}`)
  const notesAt = process.argv.indexOf('--notes')
  const notes = notesAt >= 0 ? process.argv[notesAt + 1] : undefined

  const appDir = join(repoRoot, 'app', 'apps', appId)
  const manifestPath = join(appDir, 'package.json')
  const manifest = readFileSync(manifestPath, 'utf8')
  const current = /"version":\s*"([^"]+)"/.exec(manifest)?.[1] ?? fail(`${appId}: package.json has no version`)
  if (!isValidPresetVersion(current)) fail(`${appId}: package.json version "${current}" is not X.Y.Z`)
  const next = bumpVersion(current, bump)

  writeFileSync(manifestPath, manifest.replace(/("version":\s*)"[^"]+"/, `$1"${next}"`))
  const changelogPath = join(appDir, 'CHANGELOG.md')
  const changelog = readFileSync(changelogPath, 'utf8')
  writeFileSync(changelogPath, changelog.replace(/^(# [^\n]*\n)/, `$1\n## ${next}\n${(notes ?? NOTES_PLACEHOLDER).trim()}\n`))

  console.log(`${appId}: ${current} → ${next}`)
  if (notes === undefined) {
    console.log(`write the notes for ${next} at the top of app/apps/${appId}/CHANGELOG.md`)
    return
  }
  buildRelease(appId)
  console.log('the release is complete. commit and push; once CI is green, sign the release on the publish page (address in RELEASING.md).')
}

main()
