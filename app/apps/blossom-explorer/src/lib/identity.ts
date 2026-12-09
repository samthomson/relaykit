import type { NostrEvent } from '@nostrify/nostrify'
import { BUD11_KIND, EMBEDDED_BRIDGE } from '../../../../shared/embeddedBridge'
import { isRecord, isStringRows } from '../../../../shared/guards'

/**
 * Identity for blossom actions (BUD-11 signing). Embedded in the relaykit dashboard, the
 * parent window signs on the user's behalf — no in-app login. In the app's own tab, the
 * local nostr login (if any) provides the signer.
 */

type EventTemplate = { kind: number; content: string; tags: string[][]; created_at: number }

export interface Signer {
  pubkey: string
  signEvent(template: EventTemplate): Promise<NostrEvent>
}

type BridgeMessage = { type?: string; id?: string; event?: unknown; pubkey?: unknown; token?: unknown; error?: string }

const bridgeRequest = async <T,>(
  message: BridgeMessage,
  match: (data: BridgeMessage) => boolean,
  extract: (data: BridgeMessage) => T,
  timeoutMs = 10_000,
): Promise<T> => {
  const { promise, resolve, reject } = Promise.withResolvers<T>()
  const timer = setTimeout(() => {
    cleanup()
    reject(new Error('relaykit did not answer (timeout)'))
  }, timeoutMs)
  const onMessage = (event: MessageEvent) => {
    // Only the window that embedded this app may answer.
    if (event.source !== window.parent) return
    const data: unknown = event.data
    if (!isRecord(data)) return
    const message = data as BridgeMessage
    if (!match(message)) return
    clearTimeout(timer)
    cleanup()
    if (message.error) reject(new Error(message.error))
    else resolve(extract(message))
  }
  const cleanup = () => window.removeEventListener('message', onMessage)
  window.addEventListener('message', onMessage)
  window.parent.postMessage(message, '*')
  return promise
}

const requestIdentity = (): Promise<string> =>
  bridgeRequest<string>(
    { type: EMBEDDED_BRIDGE.IDENTITY_REQUEST },
    (data) => data.type === EMBEDDED_BRIDGE.IDENTITY_RESULT,
    (data) => {
      if (typeof data.pubkey !== 'string' || !data.pubkey) throw new Error('relaykit returned no pubkey')
      return data.pubkey
    },
  )

/** A signed event only counts if it is the one we asked for, signed by the key relaykit acts as. */
const parseSignedEvent = (value: unknown, template: EventTemplate, pubkey: string): NostrEvent => {
  const unexpected = () => new Error('relaykit returned an unexpected signed event')
  if (!isRecord(value)) throw unexpected()
  const { id, sig, pubkey: signer, kind, created_at, tags, content } = value
  if (
    typeof id !== 'string' || typeof sig !== 'string' || typeof created_at !== 'number'
    || kind !== BUD11_KIND || signer !== pubkey || content !== template.content || !isStringRows(tags)
    || JSON.stringify(tags) !== JSON.stringify(template.tags)
  ) {
    throw unexpected()
  }
  return { id, sig, pubkey: signer, kind, created_at, tags, content }
}

const bridgeSigner = (pubkey: string): Signer => ({
  pubkey,
  signEvent: async (template) => {
    const id = crypto.randomUUID()
    return bridgeRequest<NostrEvent>(
      { type: EMBEDDED_BRIDGE.SIGN_REQUEST, id, event: template },
      (data) => data.type === EMBEDDED_BRIDGE.SIGN_RESULT && data.id === id,
      (data) => parseSignedEvent(data.event, template, pubkey),
    )
  },
})

export const inDashboard = (): boolean => window.parent !== window

/** The dashboard-provided signer, or null when not embedded / no extension available. */
export const getRelaykitSigner = async (): Promise<Signer | null> => {
  if (!inDashboard()) return null
  try {
    return bridgeSigner(await requestIdentity())
  } catch {
    return null
  }
}
