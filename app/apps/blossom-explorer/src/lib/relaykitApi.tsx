import { createContext, useContext, useEffect, useState } from 'react'
import { nip19 } from 'nostr-tools'
import type {
  BlossomBlobDetail,
  BlossomContentPage,
  BlossomContentQuery,
  BlossomService,
  BlossomServiceSummary,
} from '../../../../shared/blossom'
import { EMBEDDED_BRIDGE } from '../../../../shared/embeddedBridge'
import { isRecord } from '../../../../shared/guards'

/**
 * Access to the relaykit backend. An app is never on the dashboard's origin (its own port, or
 * its own domain), so it can neither read the dashboard's session nor reach `/trpc` by a relative
 * path. It asks the dashboard window that launched it — the one embedding it, or the one that
 * opened its tab — which lends the session together with its own origin, where `/trpc` answers.
 *
 * Calls use the tRPC v10 HTTP batch wire format (what the dashboard itself sends):
 * GET  <dashboard origin>/trpc/<proc>?batch=1&input={"0":<input>}
 * POST <dashboard origin>/trpc/<proc>?batch=1  body {"0":<input>}
 * response: [{"result":{"data":…}} | {"error":{…}}]
 * Response shapes are the contracts in shared/blossom.ts (served by the backend proxy).
 */

/** The content listing, scoped to one relaykit service. */
export type BlossomContentInput = BlossomContentQuery & { composeId: string }

/** The relaykit proxy procedures the explorer consumes. */
export interface RelaykitApi {
  /** The user's relaykit-deployed blossoms (for the server picker). */
  services: () => Promise<BlossomService[]>
  /** Per-service summary (or why it's unavailable); `fresh` bypasses the backend's cache. */
  summaries: (composeIds: string[], fresh?: boolean) => Promise<Record<string, BlossomServiceSummary>>
  content: (input: BlossomContentInput) => Promise<BlossomContentPage>
  blobDetail: (composeId: string, sha256: string) => Promise<BlossomBlobDetail>
  deleteBlob: (composeId: string, sha256: string) => Promise<void>
}

/** What the session is: its token plus the key it belongs to. */
export interface RelaykitSession {
  token: string
  /** The dashboard user's pubkey, as the dashboard stores it (hex or npub); null if absent. */
  pubkey: string | null
  /** The dashboard's origin: where its `/trpc` answers. */
  origin: string
}

let sessionPromise: Promise<RelaykitSession> | null = null

const requestSession = async (): Promise<RelaykitSession> => {
  // The dashboard window that launched this app: the one embedding it, else the one that opened its tab.
  const dashboard = window.parent !== window ? window.parent : window.opener
  if (!dashboard) throw new Error('not signed in to relaykit')

  const { promise, resolve, reject } = Promise.withResolvers<RelaykitSession>()
  const timer = setTimeout(() => {
    cleanup()
    reject(new Error('relaykit did not provide a session (is this app open outside the dashboard?)'))
  }, 5000)

  const onMessage = (event: MessageEvent) => {
    // Only the window that launched this app may answer.
    if (event.source !== dashboard) return
    const data: unknown = event.data
    if (!isRecord(data) || data.type !== EMBEDDED_BRIDGE.TOKEN_RESULT) return
    clearTimeout(timer)
    cleanup()
    if (typeof data.token === 'string' && data.token && typeof data.origin === 'string' && data.origin) {
      resolve({ token: data.token, pubkey: typeof data.npub === 'string' ? data.npub : null, origin: data.origin })
    } else reject(new Error('relaykit returned no session token'))
  }

  const cleanup = () => window.removeEventListener('message', onMessage)
  window.addEventListener('message', onMessage)
  dashboard.postMessage({ type: EMBEDDED_BRIDGE.TOKEN_REQUEST }, '*')
  return promise
}

export const getRelaykitSession = (): Promise<RelaykitSession> => {
  if (!sessionPromise) {
    sessionPromise = requestSession().catch((error: unknown) => {
      sessionPromise = null // allow a retry on next mount
      throw error
    })
  }
  return sessionPromise
}

const trpcCall = async <T,>(procedure: string, input: unknown, session: RelaykitSession, method: 'GET' | 'POST'): Promise<T> => {
  const batchBody = JSON.stringify({ 0: input })
  const url = method === 'GET'
    ? `${session.origin}/trpc/${procedure}?batch=1&input=${encodeURIComponent(batchBody)}`
    : `${session.origin}/trpc/${procedure}?batch=1`

  let response: Response
  try {
    response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${session.token}`,
        ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
      },
      body: method === 'POST' ? batchBody : undefined,
    })
  } catch (error) {
    throw new Error(`relaykit backend unreachable: ${error instanceof Error ? error.message : String(error)}`)
  }

  const payload: unknown = await response.json()
  const first: unknown = Array.isArray(payload) ? payload[0] : payload
  if (!isRecord(first)) throw new Error(`unexpected response from ${procedure}`)

  if ('error' in first) {
    const error: unknown = first.error
    const message = isRecord(error) && typeof error.message === 'string'
      ? error.message
      : `unknown error from ${procedure}`
    throw new Error(message)
  }
  const result: unknown = first.result
  if (!isRecord(result) || !('data' in result)) throw new Error(`no result from ${procedure}`)
  // Contract per shared/blossom.ts — single boundary cast for the pass-through proxy payload.
  return result.data as T
}

/** The dashboard stores its user as hex; older sessions may hold an npub. Both become a hex pubkey. */
const pubkeyHex = (pubkey: string | null): string | null => {
  if (!pubkey) return null
  if (/^[0-9a-f]{64}$/i.test(pubkey)) return pubkey.toLowerCase()
  try {
    const decoded = nip19.decode(pubkey)
    return decoded.type === 'npub' ? decoded.data : null
  } catch {
    return null
  }
}

const buildApi = (session: RelaykitSession): RelaykitApi => ({
  services: () => trpcCall('blossomServices', {}, session, 'GET'),
  summaries: (composeIds, fresh) => trpcCall('blossomSummaries', { composeIds, fresh }, session, 'GET'),
  content: (input) => trpcCall('blossomContent', input, session, 'GET'),
  blobDetail: (composeId, sha256) => trpcCall('blossomBlobDetail', { composeId, sha256 }, session, 'GET'),
  deleteBlob: (composeId, sha256) => trpcCall('blossomDeleteBlob', { composeId, sha256 }, session, 'POST'),
})

export type RelaykitApiState =
  | { status: 'loading' }
  | { status: 'ready'; api: RelaykitApi; myPubkey: string | null }
  | { status: 'error'; error: string }

const RelaykitApiContext = createContext<RelaykitApiState>({ status: 'loading' })

/** Resolves the dashboard session + proxy client once; children render when ready. */
export const RelaykitApiProvider = ({ children }: { children: React.ReactNode }) => {
  const [state, setState] = useState<RelaykitApiState>({ status: 'loading' })

  useEffect(() => {
    let mounted = true
    const load = async () => {
      try {
        const session = await getRelaykitSession()
        if (mounted) setState({ status: 'ready', api: buildApi(session), myPubkey: pubkeyHex(session.pubkey) })
      } catch (error) {
        if (mounted) setState({ status: 'error', error: error instanceof Error ? error.message : String(error) })
      }
    }
    void load()
    return () => {
      mounted = false
    }
  }, [])

  return <RelaykitApiContext.Provider value={state}>{children}</RelaykitApiContext.Provider>
}

export const useRelaykitApi = (): RelaykitApiState => useContext(RelaykitApiContext)
