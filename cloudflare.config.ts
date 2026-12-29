import { defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'clearpatch',
    entrypoint: './worker/index.ts',
    compatibilityDate: '2026-12-01',
    // The public address. If this is your own copy, use your domain here, or delete this line for a free workers.dev address.
    domains: ['clearpatch.live', 'www.clearpatch.live'],
    workersDev: true,
    // Requests would include visitors' addresses, so none are recorded.
    observability: { enabled: false },
  },
});
