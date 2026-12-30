/** `pnpm start`: opens the last `pnpm build`. */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'

if (!existsSync('dist/renderer/pdf.html')) {
  console.error('Nothing is built yet: run `pnpm build` first.')
  process.exit(1)
}
const electron = createRequire(import.meta.url)('electron')
const app = spawn(electron, ['dist', ...process.argv.slice(2)], { stdio: 'inherit' })
app.on('exit', (code) => process.exit(code ?? 0))
