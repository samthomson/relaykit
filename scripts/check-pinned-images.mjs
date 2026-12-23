#!/usr/bin/env node
/**
 * Every image our own builds and the stack start from must be pinned the way a preset's images must be (the rule
 * in app/shared/preset-events.ts): a full x.y.z version in the tag, or a digest. `latest`, `master`, `alpine`,
 * `3.12-alpine` move on their own, so a version wouldn't always mean the same software.
 *
 * Checks every Dockerfile's FROM lines and every compose file's image lines. Run by CI; run it by hand with
 *   node scripts/check-pinned-images.mjs
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const PINNED_VERSION = /(^|[^0-9.])\d+\.\d+\.\d+/

/** An image reference that stays put: a digest, or a tag carrying a full version. */
const isPinned = (imageRef) => imageRef.includes('@sha256:') || PINNED_VERSION.test(imageRef.slice(imageRef.lastIndexOf(':') + 1))

// release.yml is generated from docker-compose.yml, so only the source is checked. A line whose comment
// says "on purpose" is an explicit opt-out (the database stays on its 16.x line for the patch updates).
const files = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter((file) => file !== 'app/release.yml' && (/(^|\/)Dockerfile$/.test(file) || /(^|\/)(docker-compose|compose|release)\.ya?ml$/.test(file)))
const offenders = []
for (const file of files) {
  readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
    const from = /^FROM\s+(\S+)/.exec(line)?.[1]
    const image = /^\s*image:\s*["']?([^\s"'#]+)/.exec(line)?.[1]
    const reference = from ?? image
    if (!reference || reference.includes('${') || /#.*on purpose/.test(line)) return // filled in at deploy time, or opted out on purpose
    if (from && !reference.includes(':') && !reference.includes('/')) return // an earlier build stage
    if (!isPinned(reference)) offenders.push(`${file}:${index + 1} ${reference}`)
  })
}

if (offenders.length > 0) {
  console.error(`pin these to a full version or a digest, so a version always means the same software:\n  ${offenders.join('\n  ')}`)
  process.exit(1)
}
console.log(`every image reference is pinned (${files.length} files checked)`)
