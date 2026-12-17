import { EMBEDDED_BRIDGE } from '../../../../shared/embeddedBridge'

/**
 * Client side of the dashboard bridge: inside the dashboard iframe (a cross-origin frame) the extension usually does not inject,
 * so it asks relaykit — which runs top-level with the user's extension — to decrypt.
 * Rejects when not embedded (standalone tabs use their own signer/extension).
 */
export const bridgeDecrypt = (nip: 'nip04' | 'nip44', pubkey: string, ciphertext: string): Promise<string> => {
  if (window.parent === window) return Promise.reject(new Error('not embedded'))
  const id = crypto.randomUUID()
  const { promise, resolve, reject } = Promise.withResolvers<string>()
  const cleanup = () => {
    clearTimeout(timer)
    window.removeEventListener('message', onMessage)
  }
  const timer = setTimeout(() => {
    cleanup()
    reject(new Error('bridge decrypt timed out'))
  }, 15000)
  const onMessage = (event: MessageEvent) => {
    // Only the embedding dashboard may answer — anything else could forge a plaintext.
    if (event.source !== window.parent) return
    const data = event.data as { type?: string; id?: string; plaintext?: string; error?: string } | null
    if (!data || data.type !== EMBEDDED_BRIDGE.DECRYPT_RESULT || data.id !== id) return
    cleanup()
    if (typeof data.plaintext === 'string') resolve(data.plaintext)
    else reject(new Error(String(data.error ?? 'bridge decrypt failed')))
  }
  window.addEventListener('message', onMessage)
  window.parent.postMessage({ type: EMBEDDED_BRIDGE.DECRYPT_REQUEST, id, nip, pubkey, ciphertext }, '*')
  return promise
}

export const isEmbedded = (): boolean => window.parent !== window
