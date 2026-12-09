import { createRoot } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { buildRelaykitTheme, RELAYKIT_TOAST_POSITION } from '@relaykit/ui';

import { ErrorBoundary } from '@/components/ErrorBoundary';
import App from './App.tsx';
import './index.css';

const theme = buildRelaykitTheme();

createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    <MantineProvider theme={theme} defaultColorScheme="auto">
      <Notifications position={RELAYKIT_TOAST_POSITION} />
      <App />
    </MantineProvider>
  </ErrorBoundary>
);
