/** Shared nostr plumbing for the backend: one pool, signature verification, generic lookups. */
import { SimplePool } from 'nostr-tools/pool'
import { verifyEvent } from 'nostr-tools/pure'
import { nip19, type Filter } from 'nostr-tools'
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

/**
 * The events a relay holds for a filter, once it has said that is all of them (EOSE). Rejects when the
 * relay can't be reached or doesn't finish in time: a partial answer must not pass for a whole one.
 */
export const relayEvents = async (relayUrl: string, filter: Filter, timeoutMs: number): Promise<NostrEvent[]> => {
  // the pool reports a failed connection as a bare string, so it is turned into an error that names the relay
  const relay = await pool.ensureRelay(relayUrl).catch(() => {
    throw new Error(`${relayUrl} could not be reached`)
  })
  return new Promise<NostrEvent[]>((resolve, reject) => {
    const events: NostrEvent[] = []
    let settled = false
    const settle = (done: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      done()
    }
    // the library reports its own eose timeout as an EOSE, so its deadline sits beyond this one
    const sub = relay.subscribe([filter], {
      eoseTimeout: timeoutMs + 1000,
      onevent: (event) => {
        events.push(event)
      },
      oneose: () =>
        settle(() => {
          sub.close()
          resolve(events)
        }),
      onclose: (reason) => settle(() => reject(new Error(`${relay.url} stopped before answering: ${reason}`))),
    })
    const timer = setTimeout(
      () =>
        settle(() => {
          sub.close('timeout')
          reject(new Error(`${relay.url} did not answer within ${timeoutMs} ms`))
        }),
      timeoutMs,
    )
  })
}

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
