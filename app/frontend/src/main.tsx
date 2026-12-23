import React from 'react';
import ReactDOM from 'react-dom/client';
import { RubixLoader } from '@samthomson/rubix-loader';
import App from './App';
import './index.css';
import '@mantine/charts/styles.css';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { Toaster } from 'sonner';
import { buildRelaykitTheme, RELAYKIT_TOAST_POSITION } from '@relaykit/ui';
import { AuthProvider } from './contexts/AuthContext';
import { DokployProvider } from './contexts/DokployContext';
import { InsightsProvider } from './contexts/InsightsContext';
import { RefreshServicesProvider } from './contexts/RefreshServicesContext';

const theme = buildRelaykitTheme();

const toastIconSize = 43;

const ToastRubixIcon = ({ color, speed = 0.9 }: { color: string; speed?: number }) => (
  <div
    style={{
      width: 50,
      height: 50,
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: 14,
      lineHeight: 0,
      flexShrink: 0,
    }}
  >
    <RubixLoader size={toastIconSize} colors={[color]} speed={speed} />
  </div>
);

/**
 * A press on a toast's text is for selecting and copying it. Sonner would read that drag as a swipe and dismiss
 * the toast on release, so the press never reaches it; a swipe that starts on the icon or the border still dismisses.
 */
const keepToastTextSelectable = (event: PointerEvent): void => {
  const target = event.target
  if (target instanceof Element && target.closest('[data-sonner-toast] [data-content]')) event.stopPropagation()
}
document.addEventListener('pointerdown', keepToastTextSelectable, true)

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MantineProvider theme={theme} defaultColorScheme="auto">
      <AuthProvider>
        <DokployProvider>
          <RefreshServicesProvider>
            <InsightsProvider>
            <Notifications position={RELAYKIT_TOAST_POSITION} />
            <Toaster
              position={RELAYKIT_TOAST_POSITION}
              richColors={false}
              duration={7000}
              icons={{
                success: <ToastRubixIcon color="#22c55e" />,
                warning: <ToastRubixIcon color="#f59e0b" />,
                error: <ToastRubixIcon color="#ef4444" />,
                info: <ToastRubixIcon color="#3b82f6" />,
                loading: <ToastRubixIcon color="#a273f0" speed={1.15} />,
              }}
              toastOptions={{
                className: 'rk-toast',
                classNames: {
                  icon: 'rk-toast-icon',
                  content: 'rk-toast-content',
                },
              }}
            />
            <App />
            </InsightsProvider>
          </RefreshServicesProvider>
        </DokployProvider>
      </AuthProvider>
    </MantineProvider>
  </React.StrictMode>
);

