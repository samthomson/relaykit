import type { Signer } from './identity'
import type { BlossomBlobDescriptor } from '../../../../shared/blossom'

/**
 * Blossom BUD protocol client for talking to any blossom server directly from the browser
 * (BUD-01 requires CORS *). Only deterministic primitives:
 * - GET/HEAD /<sha256> (BUD-01, mandatory) — verify and fetch
 * - OPTIONS feature discovery (BUD-01, mandatory)
 * - PUT /upload (BUD-02) and DELETE /<sha256> (BUD-12), nostr-authorized per BUD-11
 * - GET /list/:pubkey (BUD-12) used ONLY when the server advertises it via OPTIONS —
 *   opportunistic, never a dependency.
 * Error bodies are surfaced verbatim — never masked.
 */

/** Normalize user input into a server origin: auto-prepend https://, drop any path. */
export const normalizeServerUrl = (input: string): string => {
  const trimmed = input.trim()
  if (!trimmed) return ''
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    return new URL(candidate).origin
  } catch {
    // Not a parseable url yet (mid-typing) — callers treat '' as "no server selected".
    return ''
  }
}

export const sha256Hex = async (data: ArrayBuffer): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** BUD-03: the hash of a blossom URL is its LAST 64-char hex run. */
export const sha256FromInput = (input: string): string | null => {
  const runs = input.trim().match(/[0-9a-fA-F]{64,}/g)
  if (!runs || runs.length === 0) return null
  return runs[runs.length - 1].slice(-64).toLowerCase()
}

type BudAction = 'upload' | 'delete' | 'list'

/**
 * BUD-11 authorization header: base64url (no padding) of a signed kind 24242 event. The token is
 * scoped to one action, one hash and one server (BUD-11 `server` tag), so a token intercepted by
 * a server is useless everywhere else. `content` must be ASCII: it goes through btoa.
 */
const budAuthHeader = async (
  signer: Signer,
  action: BudAction,
  content: string,
  serverUrl: string,
  sha256?: string,
): Promise<string> => {
  const tags: string[][] = [
    ['t', action],
    ['expiration', String(Math.floor(Date.now() / 1000) + 10 * 60)],
    ['server', new URL(normalizeServerUrl(serverUrl)).hostname],
  ]
  if (sha256) tags.push(['x', sha256])
  const event = await signer.signEvent({
    kind: 24242,
    content,
    tags,
    created_at: Math.floor(Date.now() / 1000),
  })
  const base64 = btoa(JSON.stringify(event))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
  return `Nostr ${base64}`
}

/** Blossom servers reply to errors with text/plain bodies + an X-Reason header. */
const budError = async (response: Response, context: string): Promise<Error> => {
  const body = (await response.text()).trim()
  const reason = body || response.statusText || 'unknown error'
  return new Error(`${context} failed (${response.status}): ${reason}`)
}

/** The fetch failure a browser reports for an unreachable host and a CORS-blocked reply look identical. */
const unreachable = (error: unknown): Error =>
  new Error(`server unreachable (network error, or the server blocked this request): ${error instanceof Error ? error.message : String(error)}`)

export interface BudCapabilities {
  /** Server serves GET /list/:pubkey (probed live — see budCapabilities). */
  list: boolean
  /** Listing exists but returned 401 unauthenticated (a signed request may still work). */
  listNeedsAuth: boolean
}

/**
 * Does this server list blobs? BUD-01's OPTIONS feature discovery is unreadable from a
 * browser (servers don't expose `Allow`/`Access-Control-Allow-Methods` to JS), so we ask
 * the actual question: one unauthenticated GET /list/<zero-pubkey>?limit=1.
 * 200 → lists; 401 → lists but wants auth; anything else → no listing. An unreachable
 * server throws — that is a failed check, not a server that declines to list.
 */
export const budCapabilities = async (serverUrl: string): Promise<BudCapabilities> => {
  const probe = '0'.repeat(64)
  let response: Response
  try {
    response = await fetch(`${normalizeServerUrl(serverUrl)}/list/${probe}?limit=1`)
  } catch (e) {
    throw unreachable(e)
  }
  if (response.status === 401) return { list: true, listNeedsAuth: true }
  if (!response.ok) return { list: false, listNeedsAuth: false }
  const body: unknown = await response.json().catch(() => null)
  return { list: Array.isArray(body), listNeedsAuth: false }
}

export const budList = async (
  serverUrl: string,
  pubkey: string,
  signer: Signer | null,
  max = 5000,
): Promise<BlossomBlobDescriptor[]> => {
  const url = normalizeServerUrl(serverUrl)
  const descriptors: BlossomBlobDescriptor[] = []
  let cursor: string | undefined

  for (;;) {
    const params = new URLSearchParams({ limit: '500' })
    if (cursor) params.set('cursor', cursor)
    let response = await fetch(`${url}/list/${pubkey}?${params}`)

    if (response.status === 401 && signer) {
      response = await fetch(`${url}/list/${pubkey}?${params}`, {
        headers: { Authorization: await budAuthHeader(signer, 'list', 'List blobs', url) },
      })
    }

    if (!response.ok) throw await budError(response, 'Listing blobs')

    const page: unknown = await response.json()
    if (!Array.isArray(page)) throw new Error('Listing blobs failed: server returned a non-array response')

    const batch = page as BlossomBlobDescriptor[]
    descriptors.push(...batch)

    if (batch.length < 500 || descriptors.length >= max) break
    const last = batch[batch.length - 1]
    if (!last?.sha256) break
    cursor = last.sha256
  }

  return descriptors
}

export interface BudHeadResult {
  present: boolean
  size: number | null
  type: string | null
}

/** BUD-01 HEAD /<sha256> — the mandatory has-blob check; carries Content-Type/Length. */
export const budHead = async (serverUrl: string, sha256: string): Promise<BudHeadResult> => {
  const url = normalizeServerUrl(serverUrl)
  let response: Response
  try {
    response = await fetch(`${url}/${sha256}`, { method: 'HEAD' })
  } catch (e) {
    // Some servers omit CORS headers on error responses (against BUD-01) — the browser then
    // reports a network failure. Say what actually happened instead of a bare "Failed to fetch".
    throw unreachable(e)
  }
  if (response.status === 404) return { present: false, size: null, type: null }
  if (!response.ok) throw await budError(response, 'Checking blob')
  const length = Number(response.headers.get('content-length'))
  return {
    present: true,
    size: Number.isFinite(length) && length > 0 ? length : null,
    type: response.headers.get('content-type'),
  }
}

/** BUD-02 PUT /upload — browser → server, nostr-signed. */
export const budUpload = async (serverUrl: string, file: File, signer: Signer): Promise<BlossomBlobDescriptor> => {
  const url = normalizeServerUrl(serverUrl)
  const sha256 = await sha256Hex(await file.arrayBuffer())
  const response = await fetch(`${url}/upload`, {
    method: 'PUT',
    headers: {
      Authorization: await budAuthHeader(signer, 'upload', 'Upload blob', url, sha256),
      'Content-Type': file.type || 'application/octet-stream',
    },
    body: file,
  })
  if (!response.ok) throw await budError(response, `Uploading ${file.name}`)
  return response.json() as Promise<BlossomBlobDescriptor>
}

/** BUD-12 DELETE /:sha256 — deletes the caller's own blob (owner-scoped, nostr-signed). */
export const budDelete = async (serverUrl: string, sha256: string, signer: Signer): Promise<void> => {
  const url = normalizeServerUrl(serverUrl)
  const response = await fetch(`${url}/${sha256}`, {
    method: 'DELETE',
    headers: { Authorization: await budAuthHeader(signer, 'delete', 'Delete blob', url, sha256) },
  })
  if (!response.ok) throw await budError(response, 'Deleting blob')
}

/** Absolute URL for a blob on a server: prefer the descriptor's url, fall back to hash path.
 * Servers build descriptor urls from the request's scheme, which can be http behind TLS
 * termination — upgrade to the server's public scheme to avoid mixed-content blocking. */
export const blobUrl = (serverUrl: string, sha256: string, path?: string | null, descriptorUrl?: string): string => {
  const base = normalizeServerUrl(serverUrl)
  if (descriptorUrl) {
    if (!/^https?:\/\//.test(descriptorUrl)) return `${base}/${descriptorUrl}`
    if (base.startsWith('https:') && descriptorUrl.startsWith('http:')) {
      return `https:${descriptorUrl.slice('http:'.length)}`
    }
    return descriptorUrl
  }
  if (path) return `${base}${path.startsWith('/') ? '' : '/'}${path}`
  return `${base}/${sha256}`
}
