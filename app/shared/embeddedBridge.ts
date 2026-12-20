/**
 * postMessage protocol between the relaykit dashboard and its embedded apps. One home for the
 * strings on both sides: a one-character drift would otherwise fail silently (timeouts).
 */
export const EMBEDDED_BRIDGE = {
  /** App → dashboard: please sign this nostr event. Replies with EMBEDDED_BRIDGE.SIGN_RESULT. */
  SIGN_REQUEST: 'relaykit:sign-event',
  SIGN_RESULT: 'relaykit:sign-event:result',
  /** App → dashboard: decrypt this NIP-04/NIP-44 ciphertext with the dashboard's signer. Replies with DECRYPT_RESULT. */
  DECRYPT_REQUEST: 'relaykit:decrypt',
  DECRYPT_RESULT: 'relaykit:decrypt:result',
  /** App → dashboard: the session token + npub, and the dashboard's origin (where its `/trpc` answers). Replies with EMBEDDED_BRIDGE.TOKEN_RESULT. */
  TOKEN_REQUEST: 'relaykit:get-token',
  TOKEN_RESULT: 'relaykit:token',
  /** App → dashboard: who am I acting as. Replies with EMBEDDED_BRIDGE.IDENTITY_RESULT. */
  IDENTITY_REQUEST: 'relaykit:get-identity',
  IDENTITY_RESULT: 'relaykit:identity',
} as const

/**
 * What an app event can grant its app — a closed, host-vetted vocabulary. The 30063 payload
 * names grants; relaykit maps each name to its own vetting code. Third-party apps can never
 * ship signing logic, only pick from this list.
 */
export const EMBEDDED_APP_GRANTS = ['session', 'identity', 'nip98', 'bud11', 'decrypt'] as const
export type EmbeddedAppGrant = (typeof EMBEDDED_APP_GRANTS)[number]

/** Context keys relaykit can fill into an app's launch URL — the authoring vocabulary. */
export const EMBEDDED_APP_CONTEXT_KEYS = ['relay', 'relays', 'npub', 'owner', 'server', 'serviceId', 'gateway', 'pubkey', 'siteD', 'standalone', 'session'] as const

/** Nostr event kinds the dashboard signs on an embedded app's behalf. */
export const NIP98_KIND = 27235
export const BUD11_KIND = 24242
