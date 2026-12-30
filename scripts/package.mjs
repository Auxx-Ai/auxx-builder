/**
 * `pnpm package`: packs `dist/` (run `pnpm build` first) into `release/` for the system it runs on:
 * a `.dmg` on macOS, an `.exe` installer on Windows. Neither is signed: they run on the computer
 * that made them, and others warn. `--dir` makes the unpacked app only.
 */
import { Arch, build, Platform } from 'electron-builder'
import config from '../desktop/electron-builder.config.ts'

const target = { darwin: Platform.MAC, win32: Platform.WINDOWS }[process.platform]
if (!target) {
  console.error(`The app is packaged on macOS or Windows, not ${process.platform}.`)
  process.exit(1)
}
process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false'
const dir = process.argv.includes('--dir')
const outputs = await build({
  targets: dir ? target.createTarget('dir', Arch[process.arch]) : target.createTarget(),
  config,
  publish: 'never',
})
for (const file of outputs) console.log(`  ${file}`)
