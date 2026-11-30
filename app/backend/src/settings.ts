/**
 * Relaykit's own settings store — sqlite on the /app/.relaykit data volume (survives
 * updates/restarts). One row: the whole settings object under 'relaykit'. Add future
 * settings as typed keys on RelaykitSettings with defaults; nothing else to wire.
 */
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import path from 'path'
const DATA_DIR = process.env.RELAYKIT_DATA_DIR ?? '/app/.relaykit'
const DB_FILE = path.join(DATA_DIR, 'settings.sqlite')

export type RelaykitSettings = {
  /** relays the nostr preset catalog is fetched from and published to — fully user-managed, seeded with relaykit's relay */
  catalogRelays: string[]
}

const DEFAULTS: RelaykitSettings = {
  catalogRelays: ['wss://relay.relayk.it'],
}

let db: DatabaseSync | null = null

const getDb = (): DatabaseSync => {
  if (!db) {
    mkdirSync(DATA_DIR, { recursive: true })
    db = new DatabaseSync(DB_FILE)
    db.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
  }
  return db
}

export const getRelaykitSettings = (): RelaykitSettings => {
  const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get('relaykit') as { value: string } | undefined
  if (!row) return { ...DEFAULTS }
  try {
    return { ...DEFAULTS, ...(JSON.parse(row.value) as Partial<RelaykitSettings>) }
  } catch {
    // corrupt blob — defaults apply and the next update rewrites it
    return { ...DEFAULTS }
  }
}

export const updateRelaykitSettings = (patch: Partial<RelaykitSettings>): RelaykitSettings => {
  const next = { ...getRelaykitSettings(), ...patch }
  getDb()
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run('relaykit', JSON.stringify(next))
  return next
}
