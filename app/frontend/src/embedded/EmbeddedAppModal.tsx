import { RubixLoader, RubixLoaderColor } from '@samthomson/rubix-loader'
import { ActionIcon, Box, Divider, Group, Modal, Text } from '@mantine/core'
import { IconChevronRight, IconX } from '@tabler/icons-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { serviceTypeToRubixLoaderColor } from '../lib/serviceTypeColor'
import { signNostrEvent, getNostrPublicKey } from '../lib/nostr'
import { BUD11_KIND, EMBEDDED_BRIDGE, NIP98_KIND } from '../../../shared/embeddedBridge'
import { isRecord, isStringRows } from '../../../shared/guards'
import { buildEmbeddedAppSrc, EMBEDDABLE_APPS, type EmbeddableAppId } from './registry'

type Props = {
  appId?: EmbeddableAppId
  context?: Record<string, string | undefined>
  /** For apps served by a deployed service at its own domain (not in the registry): raw iframe url + label. */
  externalSrc?: string
  externalLabel?: string
  /** Relay preset id (e.g. strfry/chapar) to refine the loader cube colour; app type comes from the registry. */
  presetId?: string | null
  onClose: () => void
}

/** The only kind-24242 events relaykit signs: a known action, one optional hash, one optional server. */
const BUD11_ACTIONS = ['upload', 'delete', 'list']
const BUD11_ALLOWED_TAGS = ['t', 'x', 'server', 'expiration']
/** Tokens live minutes, not months — a leaked token stops being useful quickly. */
const BUD11_MAX_LIFETIME_SECONDS = 15 * 60
const SHA256 = /^[0-9a-f]{64}$/
const HOSTNAME = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/

type Bud11Template = { content: string; tags: string[][] }
type Bud11Check = { refusal: string } | { template: Bud11Template }

/** Checks a sign request is a narrow, short-lived blossom auth token before it goes anywhere near the extension. */
const checkBud11 = (event: unknown): Bud11Check => {
  const refuse = (refusal: string): Bud11Check => ({ refusal })
  if (!isRecord(event) || event.kind !== BUD11_KIND) return refuse('only kind 24242 blossom auth events are signed')
  const { content, tags } = event
  if (typeof content !== 'string' || !isStringRows(tags)) return refuse('malformed event')
  if (tags.some(([name]) => !BUD11_ALLOWED_TAGS.includes(name))) return refuse('unexpected tag')
  const actions = tags.filter(([name]) => name === 't')
  if (actions.length !== 1 || !BUD11_ACTIONS.includes(actions[0][1] ?? '')) return refuse('t tag must be one of upload, delete, list')
  const hashes = tags.filter(([name]) => name === 'x')
  if (hashes.length > 1 || hashes.some(([, value]) => !SHA256.test(value ?? ''))) return refuse('x tag must be one sha256 hash')
  const servers = tags.filter(([name]) => name === 'server')
  if (servers.length > 1 || servers.some(([, value]) => !HOSTNAME.test(value ?? ''))) return refuse('server tag must be one hostname')
  const expirations = tags.filter(([name]) => name === 'expiration')
  const expiration = Number(expirations[0]?.[1])
  const now = Math.floor(Date.now() / 1000)
  if (expirations.length !== 1 || !Number.isInteger(expiration) || expiration <= now || expiration > now + BUD11_MAX_LIFETIME_SECONDS) {
    return refuse('expiration must be within 15 minutes')
  }
  return { template: { content, tags } }
}

/**
 * A cross-origin frame's window is NOT `instanceof Window` in this realm, so the check has to be
 * structural: `closed` and `postMessage` are two of the few properties every cross-origin window exposes.
 */
const isWindowSource = (source: MessageEventSource | null): source is Window =>
  source !== null && 'closed' in source && 'postMessage' in source

/** Posts a bridge reply back to the window a request came from. */
const replyTo = (event: MessageEvent, payload: Record<string, unknown>, targetOrigin: string): void => {
  if (isWindowSource(event.source)) event.source.postMessage(payload, targetOrigin)
}

export const EmbeddedAppModal = ({ appId, context, externalSrc, externalLabel, presetId, onClose }: Props) => {
  const app = appId ? EMBEDDABLE_APPS[appId] : { label: externalLabel ?? '', serviceType: null }
  const src = appId ? buildEmbeddedAppSrc(appId, context ?? {}) : externalSrc!
  const [loaded, setLoaded] = useState(false)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const color = useMemo(
    () => serviceTypeToRubixLoaderColor(app.serviceType, presetId),
    [app.serviceType, presetId],
  )
  useEffect(() => {
    setLoaded(false)
  }, [src])

  // Every handler below serves ONE sender only: the iframe this modal rendered. Anything else that
  // can reach this window (another frame, a page that opened the dashboard) is ignored, so the
  // session token and the signing bridge are never handed to a window relaykit didn't create.
  const fromOwnIframe = (event: MessageEvent): boolean =>
    event.source !== null && event.source === iframeRef.current?.contentWindow

  // Apps on their own domain can't reach the user's nip-07 extension from inside the iframe,
  // so relaykit signs http-auth events (NIP-98) on their behalf.
  useEffect(() => {
    if (!externalSrc) return
    const appOrigin = new URL(externalSrc).origin
    const onMessage = async (event: MessageEvent) => {
      if (!fromOwnIframe(event) || event.origin !== appOrigin || event.data?.type !== EMBEDDED_BRIDGE.SIGN_REQUEST) return
      const reply = (payload: Record<string, unknown>) =>
        replyTo(event, { type: EMBEDDED_BRIDGE.SIGN_RESULT, id: event.data.id, ...payload }, appOrigin)
      if (event.data.event?.kind !== NIP98_KIND) {
        reply({ error: 'relaykit only signs kind 27235 auth events for embedded apps' })
        return
      }
      try {
        reply({ event: await signNostrEvent(event.data.event) })
      } catch (err) {
        reply({ error: err instanceof Error ? err.message : String(err) })
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [externalSrc])

  // Registry apps (relaykit's own) broker blossom actions through us: they request a BUD-11 auth
  // event and we sign it with the dashboard's extension — only after checking it is a narrow,
  // short-lived token for one action.
  useEffect(() => {
    if (!appId) return
    const onMessage = async (event: MessageEvent) => {
      if (!fromOwnIframe(event) || event.data?.type !== EMBEDDED_BRIDGE.SIGN_REQUEST) return
      const reply = (payload: Record<string, unknown>) =>
        replyTo(event, { type: EMBEDDED_BRIDGE.SIGN_RESULT, id: event.data.id, ...payload }, event.origin)
      const check = checkBud11(event.data.event)
      if ('refusal' in check) {
        reply({ error: `relaykit refused to sign: ${check.refusal}` })
        return
      }
      try {
        // created_at is ours: the app never gets to backdate a token.
        const { content, tags } = check.template
        const signed = await signNostrEvent({ kind: BUD11_KIND, content, tags, created_at: Math.floor(Date.now() / 1000) })
        reply({ event: signed, pubkey: await getNostrPublicKey() })
      } catch (err) {
        reply({ error: err instanceof Error ? err.message : String(err) })
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [appId])

  // Registry apps ask who they are acting as (for "me" context) before any signing happens.
  useEffect(() => {
    if (!appId) return
    const onMessage = async (event: MessageEvent) => {
      if (!fromOwnIframe(event) || event.data?.type !== EMBEDDED_BRIDGE.IDENTITY_REQUEST) return
      const reply = (payload: Record<string, unknown>) =>
        replyTo(event, { type: EMBEDDED_BRIDGE.IDENTITY_RESULT, ...payload }, event.origin)
      try {
        reply({ pubkey: await getNostrPublicKey() })
      } catch (err) {
        reply({ error: err instanceof Error ? err.message : String(err) })
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [appId])

  // Same-origin in prod but cross-origin in dev (per-app vite ports): registry apps ask the
  // dashboard for its session so they can call backend procedures as the user.
  useEffect(() => {
    if (!appId) return
    const onMessage = (event: MessageEvent) => {
      if (!fromOwnIframe(event) || event.data?.type !== EMBEDDED_BRIDGE.TOKEN_REQUEST) return
      replyTo(
        event,
        { type: EMBEDDED_BRIDGE.TOKEN_RESULT, token: localStorage.getItem('relaykit_token'), npub: localStorage.getItem('relaykit_npub') },
        event.origin,
      )
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [appId])

  return (
    <Modal
      opened
      onClose={onClose}
      title={null}
      withCloseButton={false}
      padding={0}
      radius={0}
      size="90vw"
      centered
      styles={{
        header: { display: 'none' },
        body: { padding: 0, height: '100%', display: 'flex', flexDirection: 'column', background: 'var(--mantine-color-body)' },
        content: { height: '85vh', background: 'var(--mantine-color-body)' },
      }}
    >
      <Box px="md" py="xs" style={{ flexShrink: 0 }}>
        <Group justify="space-between" wrap="nowrap" gap="sm">
          <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
            <Box style={{ width: 32, height: 32, flexShrink: 0, lineHeight: 0 }}>
              <RubixLoader size={32} colors={[RubixLoaderColor.RelayKit]} />
            </Box>
            <Text
              size="xl"
              className="brand-title"
              c="relaykit"
              style={{ lineHeight: 1, transform: 'translateY(1px)' }}
            >
              relaykit
            </Text>
            <IconChevronRight size={14} color="var(--mantine-color-dimmed)" style={{ flexShrink: 0, opacity: 0.6 }} />
            <Box
              px={8}
              py={2}
              style={{
                border: '1px solid var(--mantine-color-default-border)',
                background: 'var(--mantine-color-default-hover)',
                minWidth: 0,
              }}
            >
              <Text size="sm" ff="monospace" fw={700} c="text" truncate>
                {app.label}
              </Text>
            </Box>
          </Group>
          <ActionIcon variant="subtle" color="gray" size="lg" onClick={onClose} aria-label="close" radius={0}>
            <IconX size={18} />
          </ActionIcon>
        </Group>
      </Box>
      <Divider />
      <Box style={{ position: 'relative', flex: 1, minHeight: 0, background: 'var(--mantine-color-body)' }}>
        {!loaded && (
          <Box
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 12,
              background: 'var(--mantine-color-body)',
              zIndex: 2,
            }}
          >
            <RubixLoader size={160} colors={[color]} />
            <Text size="sm" c="dimmed" ff="monospace">
              loading...
            </Text>
          </Box>
        )}
        <iframe
          ref={iframeRef}
          src={src}
          title={app.label}
          allow="clipboard-read; clipboard-write"
          onLoad={() => setLoaded(true)}
          style={{
            flex: 1,
            minHeight: 0,
            width: '100%',
            height: '100%',
            border: 'none',
            display: 'block',
            background: 'var(--mantine-color-body)',
          }}
        />
      </Box>
    </Modal>
  )
}
