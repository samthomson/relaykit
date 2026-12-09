import { useEffect, useState } from 'react'
import type { NostrEvent } from '@nostrify/nostrify'
import type { NUser } from '@nostrify/react/login'
import { getRelaykitSigner, inDashboard, type Signer } from '@/lib/identity'
import { useCurrentUser } from './useCurrentUser'

export type SignerState =
  | { status: 'loading' }
  | { status: 'ready'; signer: Signer; source: 'relaykit' | 'local' }
  | { status: 'anonymous' }
  | { status: 'error'; error: string }

/** The app's own nostr login, wrapped as a Signer. */
const localSigner = (user: NUser): Signer => ({
  pubkey: user.pubkey,
  signEvent: (template): Promise<NostrEvent> => user.signer.signEvent(template),
})

/**
 * Who signs blossom actions, by context: inside the dashboard, relaykit's parent bridge signs
 * with the user's extension (no in-app login); in the app's own tab, the local nostr login.
 */
export const useSigner = (): SignerState => {
  const { user } = useCurrentUser()
  const embedded = inDashboard()
  const [relaykitState, setRelaykitState] = useState<SignerState>({ status: 'loading' })

  useEffect(() => {
    if (!embedded) return
    let mounted = true
    const load = async () => {
      const signer = await getRelaykitSigner()
      if (!mounted) return
      setRelaykitState(signer ? { status: 'ready', signer, source: 'relaykit' } : { status: 'error', error: 'relaykit could not sign — is the nostr extension available?' })
    }
    void load()
    return () => {
      mounted = false
    }
  }, [embedded])

  if (!embedded) {
    return user ? { status: 'ready', signer: localSigner(user), source: 'local' } : { status: 'anonymous' }
  }
  return relaykitState
}
