/**
 * Link styles: a link's look (`appearance`, `hover`) with the markup style it draws in. Switching a
 * link to Outline or Underline while it has no line, or to Highlight while it has no fill, gives it
 * the policy's line or fill (`PDF_LINKS`) so the choice shows at once; a link that has one keeps
 * it. The Inspector, the selection bar, the Link tool and Match properties share these rules.
 */
import { PDF_LINKS } from '../../config/pdf-policy'
import type { HistoryMutation } from '../../shell/history/document-history'
import { MM_PER_POINT } from '../../units/paper'
import type { PdfDocument } from '../model/document'
import type { PdfLinkAppearance, PdfLinkHover, PdfLinkStyle } from '../model/link'
import type { PdfMarkup, PdfMarkupStyle } from '../model/markup'
import { type MarkupCommandOptions, markupById, updateMarkupsMutation } from './markups'

export const LINK_APPEARANCE_LABELS: Readonly<Record<PdfLinkAppearance, string>> = {
  hidden: 'Hidden',
  outline: 'Outline',
  underline: 'Underline',
  highlight: 'Highlight',
}

export const LINK_HOVER_LABELS: Readonly<Record<PdfLinkHover, string>> = {
  none: 'None',
  outline: 'Outline',
  invert: 'Invert',
}

/** Whether the appearance draws with the style's line (Outline, Underline). */
export const linkAppearanceLined = (appearance: PdfLinkAppearance): boolean =>
  appearance === 'outline' || appearance === 'underline'

/**
 * What `style` needs so `appearance` shows: a line (`PDF_LINKS.defaultLineColor`, width and full
 * opacity) for Outline and Underline when it has no visible line, a fill (the default highlight
 * color and opacity) for Highlight when it has none; nothing otherwise.
 */
export function linkStyleForAppearance(
  appearance: PdfLinkAppearance,
  style: PdfMarkupStyle,
): Partial<PdfMarkupStyle> {
  if (linkAppearanceLined(appearance) && (!style.strokeColor || !(style.lineWidthMm > 0)))
    return {
      strokeColor: style.strokeColor ?? PDF_LINKS.defaultLineColor,
      lineWidthMm:
        style.lineWidthMm > 0 ? style.lineWidthMm : PDF_LINKS.defaultLineWidthPt * MM_PER_POINT,
      opacity: 1,
    }
  if (appearance === 'highlight' && !style.fillColor)
    return {
      fillColor: PDF_LINKS.defaultHighlightColor,
      fillOpacity: PDF_LINKS.defaultHighlightOpacity,
    }
  return {}
}

/** `look` switched to `appearance`, its style given what that needs (`linkStyleForAppearance`). */
export function withLinkAppearance(
  look: PdfLinkStyle,
  appearance: PdfLinkAppearance,
): PdfLinkStyle {
  return {
    ...look,
    appearance,
    style: { ...look.style, ...linkStyleForAppearance(appearance, look.style) },
  }
}

/** A link markup's style and look (null for another kind). */
export function linkStyleOf(markup: PdfMarkup): PdfLinkStyle | null {
  if (markup.kind !== 'link') return null
  const { appearance, hover } = markup.geometry
  return { appearance, hover, style: structuredClone(markup.style) }
}

/**
 * Sets the appearance of the links `ids` (other kinds left out) in one step, each given the line
 * or fill it needs to show; refuses a locked link.
 */
export function setLinksAppearanceMutation(
  ids: readonly string[],
  appearance: PdfLinkAppearance,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    for (const id of ids) {
      const markup = markupById(candidate, id)
      if (markup.kind !== 'link') continue
      const style = linkStyleForAppearance(appearance, markup.style)
      updateMarkupsMutation(
        [id],
        {
          geometry: { linkAppearance: appearance },
          ...(Object.keys(style).length ? { style } : {}),
        },
        options,
      )(candidate, base)
    }
  }
}

/** Sets the hover of the links `ids` (other kinds left out) in one step. */
export function setLinksHoverMutation(
  ids: readonly string[],
  hover: PdfLinkHover,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const links = ids.filter((id) => markupById(candidate, id).kind === 'link')
    if (links.length)
      updateMarkupsMutation(links, { geometry: { linkHover: hover } }, options)(candidate, base)
  }
}

/** Writes `look` (appearance, hover and the whole style) onto the links `ids` in one step. */
export function setLinksStyleMutation(
  ids: readonly string[],
  look: PdfLinkStyle,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const links = ids.filter((id) => markupById(candidate, id).kind === 'link')
    if (!links.length) return
    const { strokeColor, fillColor, opacity, fillOpacity, lineWidthMm, linePattern } = look.style
    updateMarkupsMutation(
      links,
      {
        geometry: { linkAppearance: look.appearance, linkHover: look.hover },
        style: { strokeColor, fillColor, opacity, fillOpacity, lineWidthMm, linePattern },
      },
      options,
    )(candidate, base)
  }
}
