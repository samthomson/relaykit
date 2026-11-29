/**
 * Seed the bundled presets as nostr catalog events (kind 32267 listing + 30063 release),
 * so anyone can recreate the catalog on their own relay under their own key — the same
 * event construction the /migrate page publishes with. Standalone; not part of the app.
 *
 * Print the unsigned events (safe default):
 *   cd app/backend && yarn tsx ../scripts/seed-presets.ts
 *
 * Sign with an nsec and publish to your own relays:
 *   cd app/backend && yarn tsx ../scripts/seed-presets.ts --nsec nsec1… --relays wss://your.relay
 */
import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SimplePool } from 'nostr-tools/pool'
import { finalizeEvent, getPublicKey } from 'nostr-tools/pure'
import { nip19 } from 'nostr-tools'
import {
  buildMigrationEvents,
  parsePresetMetadata,
  type BundledPresetMigration,
} from '../shared/preset-events'

const PRESETS_DIR = join(import.meta.dirname, '..', 'presets')

/** Same assembly as the bundledPresetMigration query: metadata + compose + extra files. */
const loadBundledPresets = async (): Promise<BundledPresetMigration[]> => {
  const out: BundledPresetMigration[] = []
  for (const dir of await readdir(PRESETS_DIR)) {
    try {
      const meta = parsePresetMetadata(JSON.parse(await readFile(join(PRESETS_DIR, dir, 'metadata.json'), 'utf-8')))
      if (!meta || !meta.id || !meta.label || !meta.internalPort || !meta.serviceName) continue
      const compose = await readFile(join(PRESETS_DIR, dir, 'docker-compose.yml'), 'utf-8')
      const extraFiles: Record<string, string> = {}
      for (const file of await readdir(join(PRESETS_DIR, dir))) {
        if (file === 'metadata.json' || file === 'docker-compose.yml') continue
        if ((await stat(join(PRESETS_DIR, dir, file))).isFile()) extraFiles[file] = await readFile(join(PRESETS_DIR, dir, file), 'utf-8')
      }
      out.push({
        id: meta.id,
        name: meta.label,
        type: meta.type ?? null,
        emoji: meta.icon ?? null,
        summary: meta.description ?? null,
        repository: meta.repo ?? null,
        version: meta.version ?? '1.0.0',
        compose,
        extraFiles,
        internalPort: meta.internalPort,
        serviceName: meta.serviceName,
        requiredConfig: meta.requiredConfig,
        domainConfigKey: meta.domainConfigKey ?? null,
        extraDomains: meta.extraDomains ?? [],
      })
    } catch {
      // skip dirs without a complete preset
    }
  }
  return out
}

const args = process.argv.slice(2)
const argValue = (flag: string) => {
  const idx = args.indexOf(flag)
  return idx >= 0 ? args[idx + 1] : undefined
}
const nsec = argValue('--nsec')
const relays = args.includes('--relays') ? args.slice(args.indexOf('--relays') + 1).filter((a) => !a.startsWith('--')) : []

const presets = await loadBundledPresets()
console.log(`seed: ${presets.length} bundled presets → ${nsec && relays.length ? `publishing to ${relays.join(', ')}` : 'unsigned events (dry run)'}`)

// Unsigned events for inspection/archive (id/pubkey/created_at/sig are added at signing).
const unsigned = presets.map((preset) => {
  const events = buildMigrationEvents(preset)
  return { preset: preset.id, release: events.release, listing: events.buildListing(null) }
})
await writeFile(join(import.meta.dirname, 'seed-presets.json'), JSON.stringify(unsigned, null, 2))
console.log('wrote seed-presets.json (unsigned, next to the script)')

if (!nsec || relays.length === 0) process.exit(0)

const { type, data } = nip19.decode(nsec)
if (type !== 'nsec' || !(data instanceof Uint8Array)) throw new Error('--nsec must be an nsec1… value')
const pool = new SimplePool()
console.log(`signing as ${nip19.npubEncode(getPublicKey(data))}`)
for (const preset of presets) {
  const events = buildMigrationEvents(preset)
  const created_at = Math.floor(Date.now() / 1000)
  const release = finalizeEvent({ ...events.release, created_at }, data)
  const listing = finalizeEvent({ ...events.buildListing(release.id), created_at }, data)
  const ok = await Promise.all([pool.publish(relays, release), pool.publish(relays, listing)])
  const took = ok[0].length + ok[1].length
  if (took === 0) throw new Error(`no relay accepted the events for ${preset.id}`)
  console.log(`${preset.id}: published to ${ok[0].length}/${relays.length} relays (release), ${ok[1].length}/${relays.length} (listing)`)
}
pool.close(relays)
