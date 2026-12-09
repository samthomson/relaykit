import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NostrLoginProvider } from '@nostrify/react/login';
import { NostrProvider } from '@/nostr/NostrProvider';
import AppRouter from './AppRouter';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      staleTime: 60000, // 1 minute
    },
  },
});

// Same-origin apps share localStorage: standalone runs get an isolated login store so an
// explorer login never clobbers (or inherits) another embedded app's session.
const getLoginStorageKey = () => {
  const params = new URLSearchParams(window.location.search)
  const standalone = params.get('standalone') === '1'
  const session = params.get('session') || 'default'
  return standalone ? `nostr:login:standalone:${session}` : 'nostr:login'
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <NostrLoginProvider storageKey={getLoginStorageKey()}>
        <NostrProvider>
          <AppRouter />
        </NostrProvider>
      </NostrLoginProvider>
    </QueryClientProvider>
  );
}

export default App;
