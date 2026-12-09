import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import { buildRelaykitTheme } from '@relaykit/ui';
import { NostrLoginProvider } from '@nostrify/react/login';
import { NostrProvider } from '@/nostr/NostrProvider';

interface TestAppProps {
  children: React.ReactNode;
}

const theme = buildRelaykitTheme();

export function TestApp({ children }: TestAppProps) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return (
    <MantineProvider theme={theme}>
      <QueryClientProvider client={queryClient}>
        <NostrLoginProvider storageKey="test-login">
          <NostrProvider>
            <BrowserRouter>{children}</BrowserRouter>
          </NostrProvider>
        </NostrLoginProvider>
      </QueryClientProvider>
    </MantineProvider>
  );
}

export default TestApp;
