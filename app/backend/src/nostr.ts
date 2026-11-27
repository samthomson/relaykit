/** Shared nostr plumbing for the backend: one pool, signature verification, generic lookups. */
import { SimplePool } from 'nostr-tools/pool'
import { verifyEvent } from 'nostr-tools/pure'
import { nip19 } from 'nostr-tools'
import type { NostrEvent } from '../../shared/preset-events'

export const pool = new SimplePool()

/** Verified events only; badly signed events are dropped whole. */
export const verifiedEvents = (events: NostrEvent[]): NostrEvent[] =>
  events.filter((ev) => {
    try {
      return verifyEvent(ev)
    } catch {
      return false
    }
  })

/** The owner's NIP-65 read relays — best-effort suggestions; nothing is stored or published. */
export const fetchNip65Relays = async (ownerNpub: string, seedRelays: string[]): Promise<string[]> => {
  try {
    const { type, data } = nip19.decode(ownerNpub)
    if (type !== 'npub') return []
    const lists = await pool.querySync(seedRelays, { kinds: [10002], authors: [data as string] })
    const found = new Set<string>()
    for (const ev of lists) {
      for (const tag of ev.tags) {
        if (tag[0] !== 'r' || !tag[1]) continue
        if (!tag[2] || tag[2] === 'read') found.add(tag[1])
      }
    }
    return [...found]
  } catch {
    return []
  }
}
