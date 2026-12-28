import { defineConfig } from 'vite';

// The global tree-height files don't allow direct reads from a web page, so the
// local server passes requests through. See "Hosting it" in the README.
const canopyProxy = {
  '/canopy': {
    target: 'https://dataforgood-fb-data.s3.amazonaws.com',
    changeOrigin: true,
    rewrite: (p: string) => p.replace(/^\/canopy/, '/forests/v2/global/dinov3_global_chm_v2_ml3/chm'),
  },
};

export default defineConfig({
  base: './',
  server: { proxy: canopyProxy },
  preview: { proxy: canopyProxy },
  build: { chunkSizeWarningLimit: 900 },
});
