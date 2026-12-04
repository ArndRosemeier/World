import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { defineConfig, type Plugin } from 'vite';

// The simulation shares its state between workers in SharedArrayBuffers, which the browser only allows on a
// cross-origin isolated page: every response carries these two headers.
const ISOLATED = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

/**
 * The built site (GitHub Pages, .github/workflows/pages.yml) cannot send headers: coi-serviceworker, a service
 * worker, adds them to every response, reloading the page once on a first visit (src/app/page.ts `needIsolation`
 * waits for it). Build only: the dev and preview servers send the headers themselves.
 */
const ISOLATOR = 'coi-serviceworker.js';
function isolate(): Plugin {
  let base = '/';
  return {
    name: 'isolate',
    apply: 'build',
    configResolved(c) { base = c.base; },
    generateBundle() {
      const source = readFileSync(createRequire(import.meta.url).resolve('coi-serviceworker/coi-serviceworker.min.js'), 'utf8');
      this.emitFile({ type: 'asset', fileName: ISOLATOR, source });
    },
    transformIndexHtml: () => [{ tag: 'script', attrs: { src: `${base}${ISOLATOR}`, 'data-isolate': true }, injectTo: 'head-prepend' }],
  };
}

/**
 * The credits for the assets the people are made of (Actors' NOTICE-ASSETS.md: CC0 mostly, some hair CC-BY, which
 * must be credited), served as `credits.txt` beside the page; the "What's new" panel links it.
 */
const CREDITS = 'credits.txt';
function credits(): Plugin {
  const text = (): string => readFileSync(new URL('./node_modules/@actors/generator/NOTICE-ASSETS.md', import.meta.url), 'utf8');
  return {
    name: 'credits',
    configureServer(server) {
      server.middlewares.use(`/${CREDITS}`, (_req, res) => { res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.end(text()); });
    },
    generateBundle() { this.emitFile({ type: 'asset', fileName: CREDITS, source: text() }); },
  };
}

export default defineConfig({
  base: process.env.VITE_BASE ?? '/',
  plugins: [isolate(), credits()],
  // One three.js: the vendored packages must not bring a second copy (it would split TSL's state).
  resolve: { dedupe: ['three'] },
  server: { port: 5300, host: true, headers: ISOLATED, fs: { allow: ['.', 'vendor/assetgenerator/packages'] } },
  preview: { port: 5301, headers: ISOLATED },
  worker: { format: 'es' },
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 2000 },
});
