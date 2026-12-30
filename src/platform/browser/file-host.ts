/**
 * File access in the browser (desktop app and build targets plan, D6): the `web` and `shopify`
 * targets' `FileHost`. Picks go through a detached `<input type="file">`, saves through a temporary
 * object URL and a download link, as the app did before the platform seam. No desktop-only methods.
 */
import { trackFileSaved } from '../../analytics'
import type { FileHost } from '../platform'

/** The page the host works in; a test hands a fake. */
export interface BrowserFileEnvironment {
  document: Pick<Document, 'createElement'>
  createObjectURL(blob: Blob): string
  revokeObjectURL(url: string): void
  /** Runs `task` after the current one (the download has started by then). */
  later(task: () => void): void
}

// Read when used, not when the platform is created (a test or a worker has no `window`).
const pageEnvironment = (): BrowserFileEnvironment => ({
  get document() {
    return window.document
  },
  createObjectURL: (blob) => URL.createObjectURL(blob),
  revokeObjectURL: (url) => URL.revokeObjectURL(url),
  later: (task) => void window.setTimeout(task, 0),
})

/** Whether the page's file input can pick folders (`webkitdirectory`). */
const folderPicking = () =>
  typeof HTMLInputElement !== 'undefined' && 'webkitdirectory' in HTMLInputElement.prototype

export function browserFileHost(environment: BrowserFileEnvironment = pageEnvironment()): FileHost {
  // The input is clicked synchronously, inside the user's gesture, or the browser refuses it.
  const pick = (accept: string, multiple: boolean, folder: boolean) =>
    new Promise<File[]>((resolve) => {
      const input = environment.document.createElement('input')
      input.type = 'file'
      input.accept = accept
      input.multiple = multiple
      if (folder) input.webkitdirectory = true
      input.addEventListener('change', () => resolve([...(input.files ?? [])]), { once: true })
      input.addEventListener('cancel', () => resolve([]), { once: true })
      input.click()
    })
  return {
    pickFiles: (accept, multiple = false) => pick(accept, multiple, false),
    ...(folderPicking() ? { pickFolder: () => pick('', true, true) } : {}),
    saveFile: async (bytes, suggestedName, mime) => {
      // A Blob is used as it is, not copied (RD14: a converted Revit file kept on disk streams from
      // there); one without a type takes `mime` through a slice, which copies nothing either.
      const blob =
        bytes instanceof Blob
          ? bytes.type || !mime
            ? bytes
            : bytes.slice(0, bytes.size, mime)
          : new Blob([bytes as BlobPart], { type: mime })
      const url = environment.createObjectURL(blob)
      const link = environment.document.createElement('a')
      link.href = url
      link.download = suggestedName
      link.click()
      trackFileSaved(suggestedName)
      // Revoked after the click has started the download.
      environment.later(() => environment.revokeObjectURL(url))
      return true
    },
  }
}
