/** The parts of Electron's `Input` the reload keys read. */
export interface KeyInput {
  type: string
  key: string
  control: boolean
  meta: boolean
  alt: boolean
  shift: boolean
}

/**
 * Windows and Linux, which have no menu bar to hold Reload: Ctrl+R and F5, as in a browser. On
 * macOS the View menu's ⌘R answers instead, so nothing is taken from the window there.
 */
export function isReloadKey(platform: NodeJS.Platform, input: KeyInput): boolean {
  if (platform === 'darwin' || input.type !== 'keyDown' || input.alt || input.meta) return false
  if (input.key === 'F5') return !input.control && !input.shift
  return input.control && !input.shift && input.key.toLowerCase() === 'r'
}
