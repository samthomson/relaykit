import { BUD11_KIND } from '../../../shared/embeddedBridge'
import { isRecord, isStringRows } from '../../../shared/guards'
import type { SignPolicy } from './registry'

/**
 * What relaykit will sign for the blossom explorer: a BUD-11 auth event that is one known action,
 * one optional blob hash, one optional server, and lives minutes — nothing else gets near the
 * user's extension.
 */
const ACTIONS = ['upload', 'delete', 'list']
const ALLOWED_TAGS = ['t', 'x', 'server', 'expiration']
/** Tokens live minutes, not months — a leaked token stops being useful quickly. */
const MAX_LIFETIME_SECONDS = 15 * 60
const SHA256 = /^[0-9a-f]{64}$/
const HOSTNAME = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/

export const bud11SignPolicy: SignPolicy = (event) => {
  const refuse = (refusal: string) => ({ refusal })
  if (!isRecord(event) || event.kind !== BUD11_KIND) return refuse('only kind 24242 blossom auth events are signed')
  const { content, tags } = event
  if (typeof content !== 'string' || !isStringRows(tags)) return refuse('malformed event')
  if (tags.some(([name]) => !ALLOWED_TAGS.includes(name))) return refuse('unexpected tag')
  const actions = tags.filter(([name]) => name === 't')
  if (actions.length !== 1 || !ACTIONS.includes(actions[0][1] ?? '')) return refuse('t tag must be one of upload, delete, list')
  const hashes = tags.filter(([name]) => name === 'x')
  if (hashes.length > 1 || hashes.some(([, value]) => !SHA256.test(value ?? ''))) return refuse('x tag must be one sha256 hash')
  const servers = tags.filter(([name]) => name === 'server')
  if (servers.length > 1 || servers.some(([, value]) => !HOSTNAME.test(value ?? ''))) return refuse('server tag must be one hostname')
  const expirations = tags.filter(([name]) => name === 'expiration')
  const expiration = Number(expirations[0]?.[1])
  const now = Math.floor(Date.now() / 1000)
  if (expirations.length !== 1 || !Number.isInteger(expiration) || expiration <= now || expiration > now + MAX_LIFETIME_SECONDS) {
    return refuse('expiration must be within 15 minutes')
  }
  // created_at is relaykit's, never the app's: a token can't be backdated.
  return { template: { kind: BUD11_KIND, content, tags, created_at: now } }
}
