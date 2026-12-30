/**
 * electron-builder's configuration (`scripts/package.mjs`). It signs only where the environment has
 * the credentials (`signing-plan.ts`), and publishes nothing.
 */
import { readFileSync } from 'node:fs'
import type { Configuration } from 'electron-builder'
import { macSigning, windowsSigning } from './signing-plan.ts'

const root = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

const auxxAssociation = {
  ext: 'auxx',
  name: 'Auxx document',
  description: 'Auxx PDF document or project',
  mimeType: 'application/x-auxx',
  role: 'Editor',
  // Not the owner: another app may open these files too.
  rank: 'Default',
} as const

const config: Configuration = {
  appId: 'ai.auxx.pdf',
  productName: 'Auxx PDF',
  copyright: `Copyright © ${new Date().getFullYear()} Auxx`,
  electronVersion: String(root.devDependencies.electron).replace(/^[\^~]/, ''),
  directories: { app: 'dist', output: 'release', buildResources: 'desktop/build' },
  files: ['**/*', '!**/*.map', '!agent-shim/**'],
  extraResources: [
    { from: 'dist/agent-shim', to: 'agent-shim', filter: ['*.cjs'] },
    { from: 'desktop/build/icon.png', to: 'agent-shim/icon.png' },
    { from: 'LICENSE', to: 'LICENSE' },
    { from: 'THIRD-PARTY-NOTICES.md', to: 'THIRD-PARTY-NOTICES.md' },
  ],
  asar: true,
  nodeGypRebuild: false,
  // The build bundles every dependency, so nothing of `node_modules` is collected.
  beforeBuild: async () => false,
  // biome-ignore lint/suspicious/noTemplateCurlyInString: electron-builder expands these.
  artifactName: 'Auxx-PDF-${version}-${os}-${arch}.${ext}',
  publish: null,
  mac: {
    category: 'public.app-category.productivity',
    icon: 'icon.png',
    minimumSystemVersion: '11.0',
    target: [{ target: 'dmg', arch: ['universal'] }],
    ...macSigning(process.env),
    fileAssociations: [
      auxxAssociation,
      { ext: 'pdf', name: 'PDF document', role: 'Editor', rank: 'Default' },
    ],
  },
  win: {
    icon: 'icon-win.png',
    target: [{ target: 'nsis', arch: ['x64'] }],
    fileAssociations: [auxxAssociation],
    azureSignOptions: windowsSigning(process.env),
  },
  nsis: {
    oneClick: true,
    perMachine: false,
    allowElevation: false,
    shortcutName: 'Auxx PDF',
    deleteAppDataOnUninstall: false,
  },
}

export default config
