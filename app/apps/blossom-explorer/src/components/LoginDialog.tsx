import { useEffect, useState } from 'react'
import { Button, Divider, Modal, Stack, Text, TextInput, Textarea } from '@mantine/core'
import { useLoginActions } from '@/hooks/useLoginActions'

interface LoginDialogProps {
  opened: boolean
  onClose: () => void
}

type LoginMethod = 'extension' | 'nsec' | 'bunker'

const validateNsec = (nsec: string) => /^nsec1[a-zA-Z0-9]{58}$/.test(nsec)
const validateBunkerUri = (uri: string) => uri.startsWith('bunker://')

/** Nostr login: NIP-07 extension, nsec, or NIP-46 bunker — for the app's own-tab mode. */
export const LoginDialog = ({ opened, onClose }: LoginDialogProps) => {
  const login = useLoginActions()
  const [nsec, setNsec] = useState('')
  const [bunkerUri, setBunkerUri] = useState('')
  const [failure, setFailure] = useState<{ method: LoginMethod; message: string } | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (opened) {
      setNsec('')
      setBunkerUri('')
      setFailure(null)
      setBusy(false)
    }
  }, [opened])

  const fail = (method: LoginMethod, error: unknown) => {
    setFailure({ method, message: error instanceof Error ? error.message : String(error) })
    setBusy(false)
  }

  const loginWithExtension = async () => {
    setBusy(true)
    setFailure(null)
    try {
      await login.extension()
      onClose()
    } catch (error) {
      fail('extension', error)
    }
  }

  const loginWithNsec = () => {
    setFailure(null)
    if (!validateNsec(nsec)) {
      setFailure({ method: 'nsec', message: 'invalid nsec (should start with nsec1)' })
      return
    }
    try {
      login.nsec(nsec)
      // The secret is only needed for this one call — don't keep it in memory afterwards.
      setNsec('')
      onClose()
    } catch (error) {
      fail('nsec', error)
    }
  }

  const loginWithBunker = async () => {
    setBusy(true)
    setFailure(null)
    if (!validateBunkerUri(bunkerUri)) {
      setFailure({ method: 'bunker', message: 'invalid bunker uri (should start with bunker://)' })
      setBusy(false)
      return
    }
    try {
      await login.bunker(bunkerUri)
      setBunkerUri('')
      onClose()
    } catch (error) {
      fail('bunker', error)
    }
  }

  return (
    <Modal opened={opened} onClose={onClose} title="log in" size="sm" centered>
      <Stack gap="sm">
        <Button onClick={loginWithExtension} loading={busy} fullWidth>
          nostr extension
        </Button>
        <Divider label="or" labelPosition="center" />
        <TextInput
          label="secret key"
          placeholder="nsec1…"
          value={nsec}
          onChange={(e) => setNsec(e.currentTarget.value)}
          error={failure?.method === 'nsec' ? failure.message : undefined}
        />
        <Button variant="light" onClick={loginWithNsec} fullWidth>
          log in with key
        </Button>
        <Textarea
          label="bunker uri"
          placeholder="bunker://…"
          minRows={2}
          value={bunkerUri}
          onChange={(e) => setBunkerUri(e.currentTarget.value)}
          error={failure?.method === 'bunker' ? failure.message : undefined}
        />
        <Button variant="light" onClick={loginWithBunker} loading={busy} fullWidth>
          log in with bunker
        </Button>
        {failure?.method === 'extension' && (
          <Text size="xs" c="red">{failure.message}</Text>
        )}
      </Stack>
    </Modal>
  )
}
