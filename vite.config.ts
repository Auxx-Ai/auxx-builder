import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'

/** Read by `src/config/app-edition.ts`. Tests run without it, as the shared code's default. */
if (!process.env.VITEST) process.env.VITE_AUXX_APP = 'pdf'

/** The app's routes get `pdf.html` from the dev server, as under `app://` in the built app. */
const entryFallback: Plugin = {
  name: 'auxx-pdf-entry-fallback',
  configureServer(server) {
    server.middlewares.use((request, _response, next) => {
      const path = (request.url ?? '/').split('?')[0]
      const page = request.headers.accept?.includes('text/html') && extname(path) === ''
      if (page && !path.startsWith('/@')) request.url = '/pdf.html'
      next()
    })
  },
}

/**
 * `mdb-reader` in the browser without the Node polyfills of its `environment` module, which only
 * encrypted databases need and which do not run there. For the app and its workers.
 */
const MDB_ENVIRONMENT = fileURLToPath(
  new URL('./src/import/sources/ost/mdb-environment.ts', import.meta.url),
)
const mdbReaderEnvironment = (): Plugin => ({
  name: 'auxx-mdb-reader-environment',
  enforce: 'pre',
  resolveId(source, importer) {
    if (importer?.includes('/mdb-reader/lib/browser/') && source.endsWith('environment/index.js'))
      return MDB_ENVIRONMENT
    return null
  },
})

export default defineConfig({
  server: { port: 3930, strictPort: true, host: '127.0.0.1' },
  optimizeDeps: {
    exclude: ['mdb-reader'],
    include: [
      'pdfjs-dist/legacy/build/pdf.mjs',
      'mdb-reader > fast-xml-parser',
      'mdb-reader > pako',
    ],
  },
  plugins: [react(), tailwindcss(), mdbReaderEnvironment(), entryFallback],
  worker: { format: 'es', plugins: () => [mdbReaderEnvironment()] },
  build: {
    outDir: 'dist/renderer',
    emptyOutDir: true,
    rolldownOptions: { input: 'pdf.html' },
  },
  test: {
    include: ['src/**/*.test.ts'],
    testTimeout: 20_000,
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
  },
})
