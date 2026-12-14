import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const client = '{features,gateways,store}/**/*.{ts,tsx}';
const server = '{app/api,server,lib}/**/*.{ts,mjs}';
const minimum = { branches: 70, functions: 70, lines: 70, statements: 70 };

export default defineConfig({
  esbuild: {
    jsx: 'automatic',
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./', import.meta.url)),
    },
  },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.{ts,tsx}'],
    setupFiles: ['./vitest.setup.ts'],
    // The native controls/Markdown integration suites also run on developer laptops.
    // Bound concurrent DOM workloads instead of competing for every CPU core.
    maxWorkers: 1,
    testTimeout: 60000,
    hookTimeout: 30000,
    reporters: ['verbose'],
    coverage: {
      exclude: ['**/*.config.ts', '**/*.d.ts', 'tests/**'],
      include: [client, server],
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      thresholds: {
        [client]: minimum,
        [server]: minimum,
      }
    }
  }
});
