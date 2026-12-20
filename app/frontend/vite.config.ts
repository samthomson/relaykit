import { existsSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev serves the dashboard over https with the local dev certs (scripts/gen-dev-certs.sh, mounted
// at /dev-certs by docker-compose), like production: apps only call https addresses.
const devCerts = '/dev-certs';
const https = existsSync(`${devCerts}/key.pem`) ? { key: `${devCerts}/key.pem`, cert: `${devCerts}/cert.pem` } : undefined;

export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 25173,
    https,
    proxy: {
      '/trpc': {
        target: 'http://localhost:4000',
        changeOrigin: true,
        secure: false,
        ws: true,
      },
      '/auth': {
        target: 'http://localhost:4000',
        changeOrigin: true,
        secure: false,
      },
    },
  },
});

