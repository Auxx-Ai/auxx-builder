/**
 * The look of the selected links as the Inspector's Link section, the selection bar and Match
 * properties read it: Appearance and Hover, and the style parts the appearance draws with: the Line
 * row (width, pattern, color) for Outline and Underline, Fill for Highlight, Opacity for both. Each
 * shows one value or Mixed, over the links only.
 */
import { linkAppearanceLined } from '../commands/link-look'
import type { PdfLinkAppearance, PdfLinkHover } from '../model/link'
import type { PdfMarkup } from '../model/markup'
import type { PdfLinePattern } from '../../model/sketch'
import { fieldState, type PdfFieldState } from './markup-fields'

export interface PdfLinkLookFieldStates {
  /** The links of the selection, in its order. */
  ids: string[]
  anyLocked: boolean
  appearance: PdfFieldState<PdfLinkAppearance>
  hover: PdfFieldState<PdfLinkHover>
  /** Some link draws with its line (Outline, Underline): the Line row shows. */
  lined: boolean
  /** Some link is a Highlight: Fill shows. */
  filled: boolean
  strokeColor: PdfFieldState<string | null>
  lineWidthMm: PdfFieldState<number>
  linePattern: PdfFieldState<PdfLinePattern>
  fillColor: PdfFieldState<string | null>
  /** 0 to 1: the line's, over the links drawn with one (over all when none is). */
  opacity: PdfFieldState<number>
  /** 0 to 1: the highlight's, over the Highlights (over all when none is). */
  fillOpacity: PdfFieldState<number>
}

/** The look fields over the links among `markups`; null when there is none. */
export function linkLookFieldStates(markups: readonly PdfMarkup[]): PdfLinkLookFieldStates | null {
  const links = markups.filter((markup) => markup.kind === 'link')
  if (!links.length) return null
  const of = <V>(read: (markup: PdfMarkup) => V) => fieldState(links, read)!
  const appearances = new Set(
    links.map((link) => (link.kind === 'link' ? link.geometry.appearance : 'hidden')),
  )
  return {
    ids: links.map((link) => link.id),
    anyLocked: links.some((link) => link.locked),
    appearance: of((link) => (link.kind === 'link' ? link.geometry.appearance : 'hidden')),
    hover: of((link) => (link.kind === 'link' ? link.geometry.hover : 'outline')),
    lined: appearances.has('outline') || appearances.has('underline'),
    filled: appearances.has('highlight'),
    strokeColor: of((link) => link.style.strokeColor),
    lineWidthMm: of((link) => link.style.lineWidthMm),
    linePattern: of((link) => link.style.linePattern),
    fillColor: of((link) => link.style.fillColor),
    opacity:
      fieldState(links, (link) =>
        link.kind === 'link' && linkAppearanceLined(link.geometry.appearance)
          ? link.style.opacity
          : undefined,
      ) ?? of((link) => link.style.opacity),
    fillOpacity:
      fieldState(links, (link) =>
        link.kind === 'link' && link.geometry.appearance === 'highlight'
          ? link.style.fillOpacity
          : undefined,
      ) ?? of((link) => link.style.fillOpacity),
  }
}
