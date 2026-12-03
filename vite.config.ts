import { defineConfig } from 'vite';

// The simulation shares its state between workers in SharedArrayBuffers, which the browser only allows on a
// cross-origin isolated page: every response carries these two headers (GitHub Pages cannot set headers; the
// Pages build will add coi-serviceworker, docs/DECISION-LEDGER.md).
const ISOLATED = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  base: process.env.VITE_BASE ?? '/',
  // One three.js: the vendored packages must not bring a second copy (it would split TSL's state).
  resolve: { dedupe: ['three'] },
  server: { port: 5300, host: true, headers: ISOLATED, fs: { allow: ['.', 'vendor/assetgenerator/packages'] } },
  preview: { port: 5301, headers: ISOLATED },
  worker: { format: 'es' },
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 2000 },
});
