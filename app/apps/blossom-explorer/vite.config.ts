import path from "node:path";

import react from "@vitejs/plugin-react-swc";
import { defineConfig } from "vitest/config";

// https://vitejs.dev/config/
export default defineConfig(() => ({
  base: "/apps/blossom-explorer/",
  server: {
    host: "::",
    // Must match the devPort in app/frontend/src/embedded/registry.ts (and docker-compose port maps).
    port: 5175,
    proxy: {
      // Embedded mode calls the relaykit backend on the dashboard origin; in dev the app
      // runs on its own port, so proxy /trpc to the backend like the dashboard dev server does.
      "/trpc": {
        target: "http://localhost:4000",
        changeOrigin: true,
        secure: false,
      },
    },
  },
  plugins: [
    react(),
  ],
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
    onConsoleLog(log) {
      return !log.includes("React Router Future Flag Warning");
    },
    env: {
      DEBUG_PRINT_LIMIT: '0', // Suppress DOM output that exceeds AI context windows
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
