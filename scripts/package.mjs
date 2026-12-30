/**
 * `pnpm package`: packs `dist/` (run `pnpm build` first) into `release/` for the system it runs on:
 * a `.dmg` on macOS, an `.exe` installer on Windows. On your own computer neither is signed: they
 * run there, and other computers warn. The release workflow signs them. Options:
 *
 * - `--dir`: the unpacked app only;
 * - `--release`: stop unless the credentials to sign (and on macOS notarize) are all there.
 */
import { Arch, build, Platform } from 'electron-builder'
import config from '../desktop/electron-builder.config.ts'
import { releasable, signingPlan } from '../desktop/signing-plan.ts'

const target = { darwin: Platform.MAC, win32: Platform.WINDOWS }[process.platform]
if (!target) {
  console.error(`The app is packaged on macOS or Windows, not ${process.platform}.`)
  process.exit(1)
}
const signing = signingPlan(process.env)
if (process.argv.includes('--release') && !releasable(process.platform, signing)) {
  console.error('A release has to be signed, and on macOS notarized: its credentials are missing.')
  process.exit(1)
}
// Never pick a certificate from the keychain by accident: signing is what the environment says.
if (signing.mac === 'ad-hoc') process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false'
const dir = process.argv.includes('--dir')
const outputs = await build({
  targets: dir ? target.createTarget('dir', Arch[process.arch]) : target.createTarget(),
  config,
  publish: 'never',
})
for (const file of outputs) console.log(`  ${file}`)
