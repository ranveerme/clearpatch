import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ command, mode }) => {
  if (command === 'build' && !process.env.VITEST && !loadEnv(mode, process.cwd()).VITE_ESRI_TOKEN) {
    console.warn('\nNo VITE_ESRI_TOKEN set. That is fine on your own computer, but add one before you put the site online. See the README.\n');
  }
  return {
    base: './',
    // Runs worker/index.ts beside the page, the same way on your computer as on Cloudflare. No account is needed.
    plugins: process.env.VITEST ? [] : [cloudflare()],
    build: { chunkSizeWarningLimit: 900 },
  };
});
