/**
 * `pnpm build`: builds the desktop app into `dist/`: the window's page (`vite.config.ts`) into
 * `dist/renderer/` and the Electron processes beside it. `--shell-only` leaves the page out, for
 * `pnpm dev`, which serves it instead. `pnpm package` packs the result.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { builtinModules } from 'node:module'
import { build } from 'vite'

const OUT = 'dist'
const shellOnly = process.argv.includes('--shell-only')
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
const external = ['electron', ...builtinModules, ...builtinModules.map((name) => `node:${name}`)]

if (!shellOnly) await build()

for (const [folder, entry, file] of [
  ['main', 'desktop/main/main-pdf.ts', 'main'],
  ['preload', 'desktop/preload/preload.ts', 'preload'],
  // The stdio bridge for AI apps, run by the app's executable as Node.
  ['agent-shim', 'desktop/agent-shim/auxx-mcp.ts', 'auxx-mcp'],
  // The project folder scanner, an Electron utility process.
  ['folder-scanner', 'desktop/folder-scanner/scanner.ts', 'scanner'],
]) {
  await rm(`${OUT}/${folder}`, { recursive: true, force: true })
  await build({
    configFile: false,
    logLevel: 'warn',
    publicDir: false,
    ssr: { noExternal: true },
    define: {
      __AUXX_VERSION__: JSON.stringify(pkg.version),
      __AUXX_APP__: JSON.stringify('pdf'),
    },
    build: {
      outDir: `${OUT}/${folder}`,
      emptyOutDir: true,
      target: 'node22',
      minify: false,
      sourcemap: true,
      ssr: entry,
      rolldownOptions: {
        external,
        output: { format: 'cjs', entryFileNames: `${file}.cjs`, codeSplitting: false },
      },
    },
  })
}

await mkdir(OUT, { recursive: true })
await writeFile(
  `${OUT}/package.json`,
  `${JSON.stringify(
    {
      name: pkg.name,
      productName: 'Auxx PDF',
      description: pkg.description,
      author: 'Auxx',
      version: pkg.version,
      private: true,
      main: 'main/main.cjs',
    },
    null,
    2,
  )}\n`,
)
console.log(`Auxx PDF ${pkg.version} built in ${OUT}/`)
