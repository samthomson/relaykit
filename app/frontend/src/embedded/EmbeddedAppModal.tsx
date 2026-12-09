import { RubixLoader, RubixLoaderColor } from '@samthomson/rubix-loader'
import { ActionIcon, Box, Divider, Group, Modal, Text } from '@mantine/core'
import { IconChevronRight, IconX } from '@tabler/icons-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { serviceTypeToRubixLoaderColor } from '../lib/serviceTypeColor'
import { signNostrEvent, getNostrPublicKey } from '../lib/nostr'
import { EMBEDDED_BRIDGE, NIP98_KIND } from '../../../shared/embeddedBridge'
import { isRecord, isStringRows } from '../../../shared/guards'
import { buildEmbeddedAppSrc, EMBEDDABLE_APPS, type EmbeddableAppId, type SignPolicy } from './registry'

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

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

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

/**
 * Apps on their own domain can't reach the user's extension from inside the frame, so relaykit signs
 * NIP-98 http-auth for them — and nothing else.
 */
const nip98SignPolicy: SignPolicy = (event) => {
  if (!isRecord(event) || event.kind !== NIP98_KIND || typeof event.content !== 'string' || typeof event.created_at !== 'number' || !isStringRows(event.tags)) {
    return { refusal: 'only kind 27235 http-auth events are signed for apps on their own domain' }
  }
  return { template: { kind: NIP98_KIND, content: event.content, tags: event.tags, created_at: event.created_at } }
}

/** Runs the app's signing policy and signs exactly what it returns; every refusal comes back as its reason. */
const signFor = async (event: unknown, policy: SignPolicy | undefined): Promise<Record<string, unknown>> => {
  if (!policy) return { error: 'relaykit refused to sign: this app cannot ask relaykit to sign events' }
  const check = policy(event)
  if ('refusal' in check) return { error: `relaykit refused to sign: ${check.refusal}` }
  try {
    return { event: await signNostrEvent(check.template) }
  } catch (error) {
    return { error: errorText(error) }
  }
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

  // The bridge. An embedded app can't reach the user's session or extension by itself, so it asks
  // the dashboard: lend the session, say who the user is, sign an auth event. Exactly one sender
  // is ever served — the iframe this modal rendered — so none of it can be talked out of this
  // window by anything else. Session and identity are for relaykit's own apps only, and what gets
  // signed is whatever that app's registry entry allows.
  useEffect(() => {
    const appOrigin = externalSrc ? new URL(externalSrc).origin : null
    const signPolicy = appOrigin ? nip98SignPolicy : appId ? EMBEDDABLE_APPS[appId].sign : undefined
    const onMessage = async (event: MessageEvent) => {
      if (event.source === null || event.source !== iframeRef.current?.contentWindow) return
      // An app on its own domain is pinned to that origin as well as to being this modal's iframe.
      if (appOrigin && event.origin !== appOrigin) return
      const reply = (payload: Record<string, unknown>) => replyTo(event, payload, appOrigin ?? event.origin)
      const data: unknown = event.data
      if (!isRecord(data)) return
      if (data.type === EMBEDDED_BRIDGE.TOKEN_REQUEST && appId) {
        reply({ type: EMBEDDED_BRIDGE.TOKEN_RESULT, token: localStorage.getItem('relaykit_token'), npub: localStorage.getItem('relaykit_npub') })
      } else if (data.type === EMBEDDED_BRIDGE.IDENTITY_REQUEST && appId) {
        try {
          reply({ type: EMBEDDED_BRIDGE.IDENTITY_RESULT, pubkey: await getNostrPublicKey() })
        } catch (error) {
          reply({ type: EMBEDDED_BRIDGE.IDENTITY_RESULT, error: errorText(error) })
        }
      } else if (data.type === EMBEDDED_BRIDGE.SIGN_REQUEST) {
        reply({ type: EMBEDDED_BRIDGE.SIGN_RESULT, id: data.id, ...(await signFor(data.event, signPolicy)) })
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [appId, externalSrc])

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
