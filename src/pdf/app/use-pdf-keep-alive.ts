/**
 * The PDF app kept mounted and hidden by the router (owner answer S3). Hidden, it:
 *
 * - ends its tool, as leaving the app did when it unmounted;
 * - saves its documents' pending edits (`PdfSession.flush`);
 * - holds the drawing index's background run (`pdfViewMotion.hold`), which waits until it shows;
 * - after `APP_KEEP_ALIVE.pdfTrimAfterMs`, drops every reader's page tiles down to the
 *   low-resolution page images (`PdfSession.trimPageTiles`); its page views hold no tiles then.
 *
 * Shown, readers nobody uses (closed tabs, Set members shown before) lose their tiles after
 * `PDF_PARKED_TILES_MS` (the session's reader pool). Returns whether the app is shown.
 */
import { useEffect, useRef } from 'react'
import { APP_KEEP_ALIVE } from '../../config/app-switching-policy'
import { useAppShown, useAppVisible, useHiddenFor } from '../../shell/app-visibility'
import type { PdfSession } from '../session/pdf-session'
import { type PdfViewMotion, pdfViewMotion } from '../workspace/view-motion'

export function usePdfKeepAlive(
  session: PdfSession | null,
  endTool: () => void,
  motion: PdfViewMotion = pdfViewMotion,
): boolean {
  const shown = useAppShown()
  // Drawn beside the shown app (a split across kinds): its tool ends and its edits are saved, but
  // its view keeps drawing.
  const visible = useAppVisible()
  const latest = useRef({ session, endTool })
  latest.current = { session, endTool }
  useEffect(() => {
    if (shown) return
    latest.current.endTool()
    void latest.current.session?.flush()
    return visible ? undefined : motion.hold()
  }, [shown, visible, motion])
  useHiddenFor(APP_KEEP_ALIVE.pdfTrimAfterMs, () => latest.current.session?.trimPageTiles('all'))
  return shown
}
