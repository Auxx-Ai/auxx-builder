/**
 * The display tone of sheet previews as the shell's sheet port lends it (`SheetPreviewTone`): lists
 * outside the PDF app may not import `src/pdf` (`design-app-not-pdf`), so the rules reach them here.
 */
import type { SheetPreviewTone } from '../../shell/sheet-beside'
import { resolvePdfAppearance } from './appearance'
import { previewToneCache } from './preview-tone-cache'
import { pagePaperColor } from './tone'

export const sheetPreviewTone: SheetPreviewTone = {
  look: (preference, appTheme) =>
    resolvePdfAppearance({ preference, appTheme, showOriginalColors: false }),
  paper: pagePaperColor,
  tonedOf: previewToneCache.tonedOf,
  request: (url, look, listener) =>
    previewToneCache.wanted(url, look, false)
      ? previewToneCache.request(url, look, null, listener)
      : () => {},
  forget: previewToneCache.forget,
}
