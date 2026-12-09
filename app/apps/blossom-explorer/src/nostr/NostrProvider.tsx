import React, { useRef } from 'react';
import { NostrEvent, NostrFilter, NPool, NRelay1 } from '@nostrify/nostrify';
import { NostrContext } from '@nostrify/react';

/** Static relays — only used to drive NIP-46 bunker sessions (standalone logins). */
const RELAY_URLS = [
  'wss://relay.ditto.pub',
  'wss://relay.primal.net',
  'wss://relay.damus.io',
];

interface NostrProviderProps {
  children: React.ReactNode;
}

export const NostrProvider: React.FC<NostrProviderProps> = ({ children }) => {
  const pool = useRef<NPool | undefined>(undefined);
  if (!pool.current) {
    pool.current = new NPool({
      open(url: string) {
        return new NRelay1(url);
      },
      reqRouter(filters: NostrFilter[]) {
        const routes = new Map<string, NostrFilter[]>();
        for (const url of RELAY_URLS) {
          routes.set(url, filters);
        }
        return routes;
      },
      eventRouter(_event: NostrEvent) {
        return [...RELAY_URLS];
      },
      eoseTimeout: 2000,
    });
  }

  return <NostrContext.Provider value={{ nostr: pool.current }}>{children}</NostrContext.Provider>;
};
