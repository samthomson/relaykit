/**
 * The repo's one set of runtime shape guards, for untrusted values that arrive as `unknown`
 * (postMessage data, JSON, query strings). They narrow the container; every field stays
 * `unknown` until it is checked where it is used. Data with a known schema gets a real
 * validator (zod) instead of these.
 */

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** A nostr-event `tags` value: rows of strings. */
export const isStringRows = (value: unknown): value is string[][] =>
  Array.isArray(value) && value.every((row) => Array.isArray(row) && row.every((item) => typeof item === 'string'))
