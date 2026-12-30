/**
 * A sheet picture on Dim or Dark for what draws through the shell's sheet port
 * (`sheetPageRenderer`) and may not load PDF code: the project's Sheets and Files sections and a
 * sheet tab beside a design. The rules and the copies are the PDF side's (`SheetPreviewTone`).
 * These belong to no pane, so they follow the preference and the theme, not Show original colors.
 *
 * Only PDF pages come this way: the builder's own sheets are drawn by the builder and never pass here.
 */
import { type CSSProperties, useEffect, useMemo, useState } from 'react'
import { usePreference } from '../shell/preferences/hooks'
import { sheetPageRenderer, type SheetPreviewTone } from '../shell/sheet-beside'
import { useDarkMode } from './lib/theme'

/** Known once the renderer is loaded; null when it lends none. */
let lent: SheetPreviewTone | null | undefined

/** What a picture's box shows. */
export interface SheetPortPreview {
  /** The URL to show; null while its copy is made. */
  url: string | null
  /** The box's background: none in Original, where its white class stands. */
  paper: CSSProperties | undefined
  look: 'original' | 'dim' | 'dark'
}

/** A copy's URL for picture `url`, and the box's paper, in the current look. */
export function useSheetPortPreview(url: string | null): SheetPortPreview {
  const preference = usePreference('general.pdfAppearance', 'pdf')
  const appTheme = useDarkMode() ? 'dark' : 'light'
  const [tone, setTone] = useState(lent)
  const [made, setMade] = useState<{ url: string; look: string; shown: string } | null>(null)
  useEffect(() => {
    if (tone !== undefined) return
    let live = true
    const update = (known: SheetPreviewTone | null) => {
      lent = known
      if (live) setTone(known)
    }
    const renderer = sheetPageRenderer()
    if (renderer)
      void renderer.then(
        (loaded) => update(loaded.previewTone ?? null),
        () => {},
      )
    return () => {
      live = false
    }
  }, [tone])
  const look = tone ? tone.look(preference, appTheme) : 'original'
  useEffect(() => {
    if (!tone || look === 'original' || !url) return
    if (tone.tonedOf(url, look)) return
    return tone.request(url, look, (shown) => setMade({ url, look, shown }))
  }, [tone, look, url])
  const paper = useMemo<CSSProperties | undefined>(() => {
    // Not known yet: no white box that may turn out to be wrong.
    if (tone === undefined) return { backgroundColor: 'transparent' }
    return tone && look !== 'original' ? { backgroundColor: tone.paper(look) } : undefined
  }, [tone, look])
  if (tone === undefined) return { url: null, paper, look }
  if (!tone || look === 'original' || !url) return { url, paper, look }
  const shown =
    tone.tonedOf(url, look) ?? (made?.url === url && made.look === look ? made.shown : null)
  return { url: shown, paper, look }
}

/** Frees the copies of a picture its owner let go. */
export function forgetSheetPortPreview(url: string): void {
  lent?.forget(url)
}
