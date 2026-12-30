/**
 * Headers and footers in the viewer and thumbnails: each page's text boxes (`headerFooterMarkups`)
 * at 70 % opacity, kept while the setups, the pages, the name, the author and the day stay the
 * same, so a markup edit does not rebuild them.
 */
import { useEffect, useMemo, useState } from 'react'
import { loadFontMetricsFor, onFontMetricsLoaded } from '../../geometry/text-fonts'
import type { PdfDocument } from '../model/document'
import { HEADER_FOOTER_LIMITS, headerFooterMarkups } from '../model/header-footer'
import type { PdfMarkup } from '../model/markup'

const NONE: ReadonlyMap<string, readonly PdfMarkup[]> = new Map()

/** Today's date as `YYYY-MM-DD` (local): the viewer's Export date, refreshed on each render. */
const today = () => {
  const now = new Date()
  return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`
}

export function useHeaderFooterMarkups(
  document: Pick<PdfDocument, 'pages' | 'name' | 'records'> | null | undefined,
  options: { shown?: boolean; author?: string } = {},
): ReadonlyMap<string, readonly PdfMarkup[]> {
  const setups = document?.records.headerFooters ?? []
  const shown = options.shown !== false && setups.some((setup) => setup.enabled)
  const [metrics, setMetrics] = useState(0)
  const families = shown ? [...new Set(setups.map((setup) => setup.font.family))].join(',') : ''
  useEffect(() => {
    if (!families) return
    void loadFontMetricsFor(families.split(',') as never)
    return onFontMetricsLoaded(() => setMetrics((v) => v + 1))
  }, [families])
  const key = shown
    ? JSON.stringify([
        setups,
        document?.pages.map((p) => [p.id, p.label, p.widthMm, p.heightMm, p.rotation]),
        document?.name,
        options.author ?? '',
        today(),
        metrics,
      ])
    : ''
  return useMemo(() => {
    if (!key || !document) return NONE
    const now = new Date()
    const out = new Map<string, readonly PdfMarkup[]>()
    for (const page of document.pages) {
      const boxes = headerFooterMarkups(document, page, now, {
        author: options.author ?? '',
        opacity: HEADER_FOOTER_LIMITS.viewerOpacity,
      })
      if (boxes.length) out.set(page.id, boxes)
    }
    return out
  }, [key])
}
