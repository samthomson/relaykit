/**
 * postMessage protocol between the relaykit dashboard and its embedded apps. One home for the
 * strings on both sides: a one-character drift would otherwise fail silently (timeouts).
 */
export const EMBEDDED_BRIDGE = {
  /** App → dashboard: please sign this nostr event. Replies with EMBEDDED_BRIDGE.SIGN_RESULT. */
  SIGN_REQUEST: 'relaykit:sign-event',
  SIGN_RESULT: 'relaykit:sign-event:result',
  /** App → dashboard: the session token + npub. Replies with EMBEDDED_BRIDGE.TOKEN_RESULT. */
  TOKEN_REQUEST: 'relaykit:get-token',
  TOKEN_RESULT: 'relaykit:token',
  /** App → dashboard: who am I acting as. Replies with EMBEDDED_BRIDGE.IDENTITY_RESULT. */
  IDENTITY_REQUEST: 'relaykit:get-identity',
  IDENTITY_RESULT: 'relaykit:identity',
} as const

/** Nostr event kinds the dashboard signs on an embedded app's behalf. */
export const NIP98_KIND = 27235
export const BUD11_KIND = 24242
