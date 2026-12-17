import { RubixLoader, RubixLoaderColor } from '@samthomson/rubix-loader'
import { ActionIcon, Anchor, Box, Divider, Group, Modal, Text } from '@mantine/core'
import { IconChevronRight, IconExternalLink, IconInfoCircle, IconX } from '@tabler/icons-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { serviceTypeToRubixLoaderColor } from '../lib/serviceTypeColor'
import { decryptWithExtension, signNostrEvent, getNostrPublicKey } from '../lib/nostr'
import { EMBEDDED_BRIDGE, NIP98_KIND } from '../../../shared/embeddedBridge'
import { isRecord, isStringRows } from '../../../shared/guards'
import { buildAppSrc, type LaunchableApp, type SignPolicy } from './registry'
import { AppDetailsModal } from '../components/AppDetailsModal'
import { bud11SignPolicy } from './bud11'

type Props = {
  app: LaunchableApp
  context: Record<string, string | undefined>
  /** Relay preset id (e.g. strfry/chapar) to refine the loader cube colour; app type comes from the app itself. */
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
    return { refusal: 'only kind 27235 http-auth events are signed for embedded apps' }
  }
  return { template: { kind: NIP98_KIND, content: event.content, tags: event.tags, created_at: event.created_at } }
}

/** The closed grant vocabulary → the host-side vetting code each name buys an app. */
const SIGN_POLICIES: Record<string, SignPolicy> = { nip98: nip98SignPolicy, bud11: bud11SignPolicy }

/** A policy accepting whatever any of the app's granted policies accepts — the app's grant union. */
const unionSignPolicy = (grants: string[]): SignPolicy | undefined => {
  const policies = grants.map((g) => SIGN_POLICIES[g]).filter(Boolean)
  if (policies.length === 0) return undefined
  return (event) => {
    for (const policy of policies) {
      const check = policy(event)
      if ('template' in check) return check
    }
    return { refusal: 'this app is not granted signing for that kind of event' }
  }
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

export const EmbeddedAppModal = ({ app, context, presetId, onClose }: Props) => {
  const src = buildAppSrc(app, context)
  const [loaded, setLoaded] = useState(false)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const color = useMemo(
    () => serviceTypeToRubixLoaderColor(app.serviceType ?? null, presetId),
    [app.serviceType, presetId],
  )
  useEffect(() => {
    setLoaded(false)
  }, [src])

  // The bridge. An embedded app can't reach the user's session or extension by itself, so it asks
  // the dashboard: lend the session, say who the user is, sign an auth event. Exactly one sender
  // is ever served — the iframe this modal rendered — so none of it can be talked out of this
  // window by anything else. Everything the app gets is what its release's grants declared,
  // nothing more.
  useEffect(() => {
    const appOrigin = new URL(src, window.location.href).origin
    const maySession = app.grants.includes('session')
    const mayIdentity = app.grants.includes('identity')
    const mayDecrypt = app.grants.includes('decrypt')
    const signPolicy = unionSignPolicy(app.grants)
    const onMessage = async (event: MessageEvent) => {
      if (event.source === null || event.source !== iframeRef.current?.contentWindow) return
      // The app is pinned to the origin its URL was built from, as well as to being this modal's iframe.
      if (event.origin !== appOrigin) return
      const reply = (payload: Record<string, unknown>) => replyTo(event, payload, appOrigin)
      const data: unknown = event.data
      if (!isRecord(data)) return
      if (data.type === EMBEDDED_BRIDGE.TOKEN_REQUEST && maySession) {
        reply({ type: EMBEDDED_BRIDGE.TOKEN_RESULT, token: localStorage.getItem('relaykit_token'), npub: localStorage.getItem('relaykit_npub') })
      } else if (data.type === EMBEDDED_BRIDGE.IDENTITY_REQUEST && mayIdentity) {
        try {
          reply({ type: EMBEDDED_BRIDGE.IDENTITY_RESULT, pubkey: await getNostrPublicKey() })
        } catch (error) {
          reply({ type: EMBEDDED_BRIDGE.IDENTITY_RESULT, error: errorText(error) })
        }
      } else if (data.type === EMBEDDED_BRIDGE.DECRYPT_REQUEST && mayDecrypt && (data.nip === 'nip04' || data.nip === 'nip44') && typeof data.pubkey === 'string' && typeof data.ciphertext === 'string') {
        try {
          reply({ type: EMBEDDED_BRIDGE.DECRYPT_RESULT, id: data.id, plaintext: await decryptWithExtension(data.nip, data.pubkey, data.ciphertext) })
        } catch (error) {
          reply({ type: EMBEDDED_BRIDGE.DECRYPT_RESULT, id: data.id, error: errorText(error) })
        }
      } else if (data.type === EMBEDDED_BRIDGE.SIGN_REQUEST) {
        reply({ type: EMBEDDED_BRIDGE.SIGN_RESULT, id: data.id, ...(await signFor(data.event, signPolicy)) })
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [src, app.grants])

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
              <Group gap={6} wrap="nowrap">
                <Text size="sm" ff="monospace" fw={700} c="text" truncate style={{ minWidth: 0 }}>
                  {app.label}
                </Text>
                {app.version && (
                  <Text size="sm" ff="monospace" c="dimmed" style={{ flexShrink: 0 }}>v{app.version}</Text>
                )}
              </Group>
            </Box>
          </Group>
          <Group gap={4} wrap="nowrap">
            {/* About this app: version, address, what it may ask of relaykit. */}
            <ActionIcon variant="subtle" color="gray" size="lg" onClick={() => setDetailsOpen(true)} aria-label="about this app" radius={0}>
              <IconInfoCircle size={18} />
            </ActionIcon>
            {/* The app in its own tab: a full page on the app's origin, with the user's extension. */}
            <Anchor href={src} target="_blank" rel="noreferrer">
              <ActionIcon variant="subtle" color="gray" size="lg" aria-label="open in new tab" radius={0}>
                <IconExternalLink size={16} />
              </ActionIcon>
            </Anchor>
            <ActionIcon variant="subtle" color="gray" size="lg" onClick={onClose} aria-label="close" radius={0}>
              <IconX size={18} />
            </ActionIcon>
          </Group>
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
          // Apps never share the dashboard's origin (their own domain, or the apps port), so the
          // browser keeps their storage and session apart; the bridge below is the only way in.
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
      <AppDetailsModal app={app} opened={detailsOpen} onClose={() => setDetailsOpen(false)} />
    </Modal>
  )
}
