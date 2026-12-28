import { defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'clearpatch',
    entrypoint: './worker/index.ts',
    compatibilityDate: '2026-12-01',
    // Requests would include visitors' addresses, so none are recorded.
    observability: { enabled: false },
  },
});
