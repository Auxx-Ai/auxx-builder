/**
 * `pnpm dev`: builds the Electron processes, serves the page with Vite and opens the app on it.
 * Closing the app stops the server.
 */
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { createServer } from 'vite'

const electron = createRequire(import.meta.url)('electron')
const built = spawnSync(process.execPath, ['scripts/build.mjs', '--shell-only'], {
  stdio: 'inherit',
})
if (built.status !== 0) process.exit(built.status ?? 1)

const server = await createServer()
await server.listen()
const app = spawn(electron, ['dist', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: { ...process.env, AUXX_DESKTOP_DEV_URL: server.resolvedUrls.local[0] },
})
app.on('exit', async (code) => {
  await server.close()
  process.exit(code ?? 0)
})
