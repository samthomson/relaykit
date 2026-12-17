import { SimplePool } from 'nostr-tools/pool';
import { PRESET_RELEASE_KIND } from '../../../shared/preset-events';

export type RelayRejection = { relay: string; reason: string };

/** Publish to each relay and keep what every rejecting relay said. */
export const publishToRelays = async (
  pool: SimplePool,
  relays: string[],
  event: { id: string; kind: number; pubkey: string; created_at: number; tags: string[][]; content: string; sig: string },
): Promise<{ accepted: number; rejections: RelayRejection[] }> => {
  const verdicts = await Promise.all(
    relays.map(async (url) => {
      const relay = await pool.ensureRelay(url);
      if (!relay) return { relay: url, reason: 'connection failed' };
      try {
        await relay.publish(event);
        return null;
      } catch (e) {
        return { relay: url, reason: e instanceof Error ? e.message : String(e) };
      }
    }),
  );
  return {
    accepted: verdicts.filter((v) => v === null).length,
    rejections: verdicts.filter((v): v is RelayRejection => v !== null),
  };
};

export const describeRejections = (rejections: RelayRejection[]): string =>
  rejections.map((r) => `${r.relay}: ${r.reason}`).join('; ');

/** A release coordinate (kind 30063, d = appId@version) may only ever hold one event:
 * publishing it again would replace it. Versions are one-offs — refuse before signing. */
export const releaseCoordinateTaken = async (
  pubkey: string,
  appId: string,
  version: string,
  relays: string[],
): Promise<boolean> => {
  const pool = new SimplePool();
  try {
    const existing = await pool.querySync(relays, {
      kinds: [PRESET_RELEASE_KIND],
      authors: [pubkey],
      '#d': [`${appId}@${version}`],
    });
    return existing.length > 0;
  } finally {
    pool.close(relays);
  }
};

 // Nostr NIP-07 browser extension interface
declare global {
  interface Window {
    nostr?: {
      getPublicKey(): Promise<string>;
      signEvent(event: {
        kind: number;
        created_at: number;
        content: string;
      }): Promise<{
        id: string;
        pubkey: string;
        created_at: number;
        kind: number;
        tags: string[][];
        content: string;
        sig: string;
      }>;
      nip04?: { decrypt(pubkey: string, ciphertext: string): Promise<string> };
      nip44?: { decrypt(pubkey: string, ciphertext: string): Promise<string> };
    };
  }
}

export async function checkNostrExtension(): Promise<boolean> {
  return !!window.nostr;
}

export async function getNostrPublicKey(): Promise<string> {
  if (!window.nostr) {
    throw new Error('Nostr extension not found. Please install a Nostr browser extension like Alby or nos2x.');
  }
  return await window.nostr.getPublicKey();
}

export const signNostrEvent = async (event: { kind: number; created_at: number; tags: string[][]; content: string }) => {
  if (!window.nostr) {
    throw new Error('Nostr extension not found');
  }
  return await window.nostr.signEvent(event);
}

/** NIP-04/NIP-44 decrypt via the dashboard's own extension — the bridge's `decrypt` grant. */
export const decryptWithExtension = async (nip: 'nip04' | 'nip44', pubkey: string, ciphertext: string): Promise<string> => {
  if (!window.nostr) throw new Error('Nostr extension not found');
  const api = nip === 'nip04' ? window.nostr.nip04 : window.nostr.nip44;
  if (!api) throw new Error(`extension does not support ${nip.toUpperCase()}`);
  return await api.decrypt(pubkey, ciphertext);
};

export async function signNostrChallenge(challenge: string): Promise<any> {
  if (!window.nostr) {
    throw new Error('Nostr extension not found');
  }

  const event = {
    kind: 22242, // NIP-42 auth event kind
    created_at: Math.floor(Date.now() / 1000),
    tags: [],
    content: challenge,
  };

  return await window.nostr.signEvent(event);
}
