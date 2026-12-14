import { builtinModules } from 'node:module';
import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTypescript from 'eslint-config-next/typescript';

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  { settings: { react: { version: '19.2' }, next: { rootDir: 'apps/web' } } },
  {
    files: ['apps/web/**/*.{ts,tsx}', 'packages/domain/**/*.ts'],
    rules: {
      '@next/next/no-html-link-for-pages': 'off',
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    files: ['apps/frontend/**/*.{js,mjs,ts,tsx}'],
    rules: {
      '@next/next/no-html-link-for-pages': 'off',
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    files: [
      'apps/frontend/src/**/*.{js,mjs,ts,tsx}',
      'apps/web/{features,gateways,store}/**/*.{js,mjs,ts,tsx}',
      'packages/domain/src/**/*.{js,mjs,ts,tsx}',
    ],
    rules: {
      'no-restricted-imports': ['error', {
        paths: builtinModules.filter(name => !name.startsWith('node:')),
        patterns: [{
          group: ['node:*', 'server-only', 'next/server', 'next/headers', '@supabase/*',
            '**/server/**', '**/lib/supabase/**'],
          message: 'Use a same-origin API gateway for server operations.',
        }],
      }],
    },
  },
  globalIgnores([
    '**/.next/**',
    '**/.next-*/**',
    '**/coverage/**',
    'apps/frontend/dist/**',
    'apps/frontend/.prerender/**',
    '**/node_modules/**',
    '**/playwright-report/**',
    '**/test-results/**',
    'doc/**',
  ]),
]);
