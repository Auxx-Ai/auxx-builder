/**
 * Default style per markup kind (PDF-2 brief, decision 8): the last style used for a kind is
 * remembered per browser (`localStorage`, `auxx-pdf-markup-defaults`, version 1) and given to the
 * next markup of that kind; a kind never used starts from Bluebeam's defaults
 * (`DEFAULT_MARKUP_STYLE`). An invalid stored style is ignored for its kind only. The Tool Chest
 * replaces this in PDF-4.
 *
 * WIRING for `P2-h`/`P2-i` (tools/common.ts "default style read and write"): read with
 * `markupDefaultStyle(kind)` when a tool starts a markup, write with `rememberMarkupStyle(kind,
 * style)` when it commits one.
 *
 * Links remember their look beside their style: `linkLook` (appearance and hover) in the same
 * value, read with `markupDefaultLinkLook` (the default look, Highlight with hover Outline, before
 * anyone sets one) and written with `rememberLinkLook`. A value without it reads as before; one of
 * a build before it is kept when a style is remembered.
 *
 * The labelled plain kinds remember their label font the same way: `labelFonts` per kind in the
 * same value, read with `markupDefaultLabelFont` (none: the default font) and written with
 * `rememberLabelFont`. An invalid one is dropped for its kind only.
 *
 * Lines and arrows remember their ends the same way: `lineEnds` per kind in the same value, read
 * with `markupDefaultLineEnds` (none: the kind's default) and written with `rememberLineEnds`. A
 * value without them reads as before; an invalid pair is dropped for its kind only. A callout's
 * leader end is kept as `leaderEnds`, read with `markupDefaultLeaderEnd` and written with
 * `rememberLeaderEnd`, by the same rules.
 *
 * Their sizes go with them (ES10): `lineEndSizes` per line kind (`[start, end]`, null for Auto) and
 * `leaderEndSizes` per leader kind, read with `markupDefaultLineEndSizes` and
 * `markupDefaultLeaderEndSize` and written with `rememberLineEndSizes` and `rememberLeaderEndSize`.
 * Auto is not stored; an invalid size is dropped for its kind only.
 */
import { browserStorage, readJson, writeJson } from '../../shell/preference-values'
import { labelFontErrors, normalLabelFont, takesLabelFont } from '../model/label-font'
import { styleErrors } from '../model/markup-validation'
import {
  PDF_LINK_APPEARANCES,
  PDF_LINK_DEFAULT_LOOK,
  PDF_LINK_HOVERS,
  type PdfLinkLook,
} from '../model/link'
import {
  asPdfLineEnd,
  defaultLineEnds,
  isPdfEndSizeMm,
  DEFAULT_LEADER_END,
  defaultMarkupStyle,
  LEADER_END_KINDS,
  LINE_END_KINDS,
  PDF_MARKUP_KINDS,
  type PdfEndSize,
  type PdfLabelFont,
  type PdfLeaderEndKind,
  type PdfLineEnd,
  type PdfLineEndKind,
  type PdfLineEndSizes,
  type PdfLineEnds,
  type PdfMarkupKind,
  type PdfMarkupStyle,
  savedLineEndSizes,
} from '../model/markup'

export const PDF_MARKUP_DEFAULTS_KEY = 'auxx-pdf-markup-defaults'
export const PDF_MARKUP_DEFAULTS_VERSION = 1

export type PdfMarkupDefaults = Partial<Record<PdfMarkupKind, PdfMarkupStyle>>
/** The remembered label font per labelled plain kind (TF2). */
export type PdfLabelFontDefaults = Partial<Record<PdfMarkupKind, PdfLabelFont>>
/** The remembered line ends per line kind (BP10). */
export type PdfLineEndDefaults = Partial<Record<PdfLineEndKind, PdfLineEnds>>
/** The remembered leader end per kind whose tool draws a leader (BP10). */
export type PdfLeaderEndDefaults = Partial<Record<PdfLeaderEndKind, PdfLineEnd>>
/** The remembered end sizes per line kind (ES10): `[start, end]`, null for Auto. */
export type PdfLineEndSizeDefaults = Partial<Record<PdfLineEndKind, PdfLineEndSizes>>
/** The remembered leader end size per leader kind (ES10). */
export type PdfLeaderEndSizeDefaults = Partial<Record<PdfLeaderEndKind, number>>

interface StoredDefaults {
  version: typeof PDF_MARKUP_DEFAULTS_VERSION
  styles: PdfMarkupDefaults
  /** The look of the next link (LK11); absent: the default. */
  linkLook?: PdfLinkLook
  /** The label font of the next labelled plain markup per kind (TF2); absent: the default. */
  labelFonts?: PdfLabelFontDefaults
  /** The ends of the next line or arrow per kind (BP10); absent: the kind's default. */
  lineEnds?: PdfLineEndDefaults
  /** The leader end of the next callout (BP10); absent: `DEFAULT_LEADER_END`. */
  leaderEnds?: PdfLeaderEndDefaults
  /** The end sizes of the next line or arrow per kind (ES10); absent: Auto. */
  lineEndSizes?: PdfLineEndSizeDefaults
  /** The leader end size of the next callout (ES10); absent: Auto. */
  leaderEndSizes?: PdfLeaderEndSizeDefaults
}

/** The valid remembered styles of a stored value; anything else is dropped. */
export function restoreMarkupDefaults(value: unknown): PdfMarkupDefaults {
  if (!value || typeof value !== 'object') return {}
  const stored = value as Partial<StoredDefaults>
  if (stored.version !== PDF_MARKUP_DEFAULTS_VERSION) return {}
  if (!stored.styles || typeof stored.styles !== 'object') return {}
  const styles: PdfMarkupDefaults = {}
  for (const kind of PDF_MARKUP_KINDS) {
    // A style not in the current shape is dropped (no remembered style is upgraded).
    const style = (stored.styles as Record<string, unknown>)[kind]
    if (style !== undefined && styleErrors(style, kind, 'A remembered style').length === 0)
      styles[kind] = structuredClone(style as PdfMarkupStyle)
  }
  return styles
}

export function readMarkupDefaults(storage: Pick<Storage, 'getItem'>): PdfMarkupDefaults {
  return readJson(storage, PDF_MARKUP_DEFAULTS_KEY, restoreMarkupDefaults, () => ({}))
}

/** The style a new markup of `kind` takes: the remembered one, else Bluebeam's default. */
export function markupDefaultStyle(
  kind: PdfMarkupKind,
  storage: Pick<Storage, 'getItem'> = browserStorage(),
): PdfMarkupStyle {
  return readMarkupDefaults(storage)[kind] ?? defaultMarkupStyle(kind)
}

/** The remembered link look of a stored value, or null when it has none or it is invalid. */
export function restoreLinkLook(value: unknown): PdfLinkLook | null {
  if (!value || typeof value !== 'object') return null
  const stored = value as Partial<StoredDefaults>
  if (stored.version !== PDF_MARKUP_DEFAULTS_VERSION) return null
  const look = stored.linkLook as Partial<PdfLinkLook> | undefined
  if (!look || typeof look !== 'object') return null
  const appearance = PDF_LINK_APPEARANCES.find((value) => value === look.appearance)
  const hover = PDF_LINK_HOVERS.find((value) => value === look.hover)
  return appearance && hover ? { appearance, hover } : null
}

const readLinkLook = (storage: Pick<Storage, 'getItem'>): PdfLinkLook | null =>
  readJson(storage, PDF_MARKUP_DEFAULTS_KEY, restoreLinkLook, () => null)

/** The look a new link takes: the remembered one, else the default (Highlight, hover Outline). */
export function markupDefaultLinkLook(
  storage: Pick<Storage, 'getItem'> = browserStorage(),
): PdfLinkLook {
  return readLinkLook(storage) ?? { ...PDF_LINK_DEFAULT_LOOK }
}

/** The valid remembered label fonts of a stored value (TF2); anything else is dropped. */
export function restoreLabelFonts(value: unknown): PdfLabelFontDefaults {
  if (!value || typeof value !== 'object') return {}
  const stored = value as Partial<StoredDefaults>
  if (stored.version !== PDF_MARKUP_DEFAULTS_VERSION) return {}
  if (!stored.labelFonts || typeof stored.labelFonts !== 'object') return {}
  const fonts: PdfLabelFontDefaults = {}
  for (const kind of PDF_MARKUP_KINDS) {
    const font = (stored.labelFonts as Record<string, unknown>)[kind]
    if (
      font !== undefined &&
      takesLabelFont(kind) &&
      labelFontErrors(font, 'A remembered label font').length === 0
    )
      fonts[kind] = structuredClone(font as PdfLabelFont)
  }
  return fonts
}

const readLabelFonts = (storage: Pick<Storage, 'getItem'>): PdfLabelFontDefaults =>
  readJson(storage, PDF_MARKUP_DEFAULTS_KEY, restoreLabelFonts, () => ({}))

/** The label font a new markup of `kind` takes: the remembered one, else none (the default). */
export function markupDefaultLabelFont(
  kind: PdfMarkupKind,
  storage: Pick<Storage, 'getItem'> = browserStorage(),
): PdfLabelFont | undefined {
  const font = readLabelFonts(storage)[kind]
  return font && structuredClone(font)
}

const validLineEnds = (value: unknown): PdfLineEnds | null => {
  if (!Array.isArray(value) || value.length !== 2) return null
  const [start, end] = value.map(asPdfLineEnd)
  return start && end ? [start, end] : null
}

/** The valid remembered line ends of a stored value (BP10); anything else is dropped. */
export function restoreLineEnds(value: unknown): PdfLineEndDefaults {
  if (!value || typeof value !== 'object') return {}
  const stored = value as Partial<StoredDefaults>
  if (stored.version !== PDF_MARKUP_DEFAULTS_VERSION) return {}
  if (!stored.lineEnds || typeof stored.lineEnds !== 'object') return {}
  const kept: PdfLineEndDefaults = {}
  for (const kind of LINE_END_KINDS as ReadonlySet<PdfLineEndKind>) {
    const ends = validLineEnds(stored.lineEnds[kind])
    if (ends) kept[kind] = ends
  }
  return kept
}

const readLineEnds = (storage: Pick<Storage, 'getItem'>): PdfLineEndDefaults =>
  readJson(storage, PDF_MARKUP_DEFAULTS_KEY, restoreLineEnds, () => ({}))

/** The line ends a new line or arrow takes: the remembered ones, else the kind's default. */
export function markupDefaultLineEnds(
  kind: PdfLineEndKind,
  storage: Pick<Storage, 'getItem'> = browserStorage(),
): PdfLineEnds {
  return readLineEnds(storage)[kind] ?? defaultLineEnds(kind)
}

/** The valid remembered leader ends of a stored value (BP10); anything else is dropped. */
export function restoreLeaderEnds(value: unknown): PdfLeaderEndDefaults {
  if (!value || typeof value !== 'object') return {}
  const stored = value as Partial<StoredDefaults>
  if (stored.version !== PDF_MARKUP_DEFAULTS_VERSION) return {}
  if (!stored.leaderEnds || typeof stored.leaderEnds !== 'object') return {}
  const kept: PdfLeaderEndDefaults = {}
  for (const kind of LEADER_END_KINDS as ReadonlySet<PdfLeaderEndKind>) {
    const end = asPdfLineEnd(stored.leaderEnds[kind])
    if (end) kept[kind] = end
  }
  return kept
}

const readLeaderEnds = (storage: Pick<Storage, 'getItem'>): PdfLeaderEndDefaults =>
  readJson(storage, PDF_MARKUP_DEFAULTS_KEY, restoreLeaderEnds, () => ({}))

/** The leader end a new callout takes: the remembered one, else `DEFAULT_LEADER_END`. */
export function markupDefaultLeaderEnd(
  kind: PdfLeaderEndKind,
  storage: Pick<Storage, 'getItem'> = browserStorage(),
): PdfLineEnd {
  return readLeaderEnds(storage)[kind] ?? DEFAULT_LEADER_END
}

const validEndSize = (value: unknown): PdfEndSize | undefined =>
  value === null ? null : isPdfEndSizeMm(value) ? value : undefined

/** The valid remembered end sizes of a stored value (ES10); anything else is dropped. */
export function restoreLineEndSizes(value: unknown): PdfLineEndSizeDefaults {
  if (!value || typeof value !== 'object') return {}
  const stored = value as Partial<StoredDefaults>
  if (stored.version !== PDF_MARKUP_DEFAULTS_VERSION) return {}
  if (!stored.lineEndSizes || typeof stored.lineEndSizes !== 'object') return {}
  const kept: PdfLineEndSizeDefaults = {}
  for (const kind of LINE_END_KINDS as ReadonlySet<PdfLineEndKind>) {
    const pair: unknown = stored.lineEndSizes[kind]
    if (!Array.isArray(pair) || pair.length !== 2) continue
    const [start, end] = pair.map(validEndSize)
    const sizes = start !== undefined && end !== undefined && savedLineEndSizes([start, end])
    if (sizes) kept[kind] = sizes
  }
  return kept
}

const readLineEndSizes = (storage: Pick<Storage, 'getItem'>): PdfLineEndSizeDefaults =>
  readJson(storage, PDF_MARKUP_DEFAULTS_KEY, restoreLineEndSizes, () => ({}))

/** The end sizes a new line or arrow takes (ES10): the remembered ones, else both Auto. */
export function markupDefaultLineEndSizes(
  kind: PdfLineEndKind,
  storage: Pick<Storage, 'getItem'> = browserStorage(),
): PdfLineEndSizes {
  const sizes = readLineEndSizes(storage)[kind]
  return sizes ? [sizes[0], sizes[1]] : [null, null]
}

/** The valid remembered leader end sizes of a stored value (ES10); anything else is dropped. */
function restoreLeaderEndSizes(value: unknown): PdfLeaderEndSizeDefaults {
  if (!value || typeof value !== 'object') return {}
  const stored = value as Partial<StoredDefaults>
  if (stored.version !== PDF_MARKUP_DEFAULTS_VERSION) return {}
  if (!stored.leaderEndSizes || typeof stored.leaderEndSizes !== 'object') return {}
  const kept: PdfLeaderEndSizeDefaults = {}
  for (const kind of LEADER_END_KINDS as ReadonlySet<PdfLeaderEndKind>) {
    const size: unknown = stored.leaderEndSizes[kind]
    if (isPdfEndSizeMm(size)) kept[kind] = size
  }
  return kept
}

const readLeaderEndSizes = (storage: Pick<Storage, 'getItem'>): PdfLeaderEndSizeDefaults =>
  readJson(storage, PDF_MARKUP_DEFAULTS_KEY, restoreLeaderEndSizes, () => ({}))

/** The leader end size a new callout takes (ES10): the remembered one, else Auto (null). */
export function markupDefaultLeaderEndSize(
  kind: PdfLeaderEndKind,
  storage: Pick<Storage, 'getItem'> = browserStorage(),
): PdfEndSize {
  return readLeaderEndSizes(storage)[kind] ?? null
}

/** One part of the stored value changed; the parts not named are kept as stored. */
function writeDefaults(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  change: Partial<Omit<StoredDefaults, 'version'>>,
): void {
  const linkLook = change.linkLook ?? readLinkLook(storage)
  const labelFonts = change.labelFonts ?? readLabelFonts(storage)
  const lineEnds = change.lineEnds ?? readLineEnds(storage)
  const leaderEnds = change.leaderEnds ?? readLeaderEnds(storage)
  const lineEndSizes = change.lineEndSizes ?? readLineEndSizes(storage)
  const leaderEndSizes = change.leaderEndSizes ?? readLeaderEndSizes(storage)
  const stored: StoredDefaults = {
    version: PDF_MARKUP_DEFAULTS_VERSION,
    styles: change.styles ?? readMarkupDefaults(storage),
    ...(linkLook ? { linkLook } : {}),
    ...(Object.keys(labelFonts).length ? { labelFonts } : {}),
    ...(Object.keys(lineEnds).length ? { lineEnds } : {}),
    ...(Object.keys(leaderEnds).length ? { leaderEnds } : {}),
    ...(Object.keys(lineEndSizes).length ? { lineEndSizes } : {}),
    ...(Object.keys(leaderEndSizes).length ? { leaderEndSizes } : {}),
  }
  writeJson(storage, PDF_MARKUP_DEFAULTS_KEY, stored)
}

/**
 * Remembers the label font of `kind` (TF2; undefined or the default font: none); other kinds, the
 * styles and the link look are kept. A kind without a label or an invalid font is not stored.
 */
export function rememberLabelFont(
  kind: PdfMarkupKind,
  font: PdfLabelFont | undefined,
  storage: Pick<Storage, 'getItem' | 'setItem'> = browserStorage(),
): boolean {
  if (!takesLabelFont(kind)) return false
  const saved = normalLabelFont(font)
  if (saved && labelFontErrors(saved, 'A remembered label font').length) return false
  const { [kind]: _old, ...others } = readLabelFonts(storage)
  writeDefaults(storage, { labelFonts: saved ? { ...others, [kind]: saved } : others })
  return true
}

/** Remembers the line ends of `kind` (BP10); invalid ends are not stored. Other values are kept. */
export function rememberLineEnds(
  kind: PdfLineEndKind,
  ends: PdfLineEnds,
  storage: Pick<Storage, 'getItem' | 'setItem'> = browserStorage(),
): boolean {
  const saved = validLineEnds(ends)
  if (!saved) return false
  writeDefaults(storage, { lineEnds: { ...readLineEnds(storage), [kind]: saved } })
  return true
}

/** Remembers the leader end of `kind` (BP10); an invalid end is not stored. Other values are kept. */
export function rememberLeaderEnd(
  kind: PdfLeaderEndKind,
  end: PdfLineEnd,
  storage: Pick<Storage, 'getItem' | 'setItem'> = browserStorage(),
): boolean {
  const saved = asPdfLineEnd(end)
  if (!saved) return false
  writeDefaults(storage, { leaderEnds: { ...readLeaderEnds(storage), [kind]: saved } })
  return true
}

/**
 * Remembers the end sizes of `kind` (ES10): both Auto removes the kind's; a size out of range is
 * not stored. Other values are kept.
 */
export function rememberLineEndSizes(
  kind: PdfLineEndKind,
  sizes: PdfLineEndSizes,
  storage: Pick<Storage, 'getItem' | 'setItem'> = browserStorage(),
): boolean {
  if (sizes.some((size) => validEndSize(size) === undefined)) return false
  const saved = savedLineEndSizes(sizes)
  const { [kind]: _old, ...others } = readLineEndSizes(storage)
  writeDefaults(storage, { lineEndSizes: saved ? { ...others, [kind]: saved } : others })
  return true
}

/**
 * Remembers the leader end size of `kind` (ES10): null (Auto) removes the kind's; a size out of
 * range is not stored. Other values are kept.
 */
export function rememberLeaderEndSize(
  kind: PdfLeaderEndKind,
  size: PdfEndSize,
  storage: Pick<Storage, 'getItem' | 'setItem'> = browserStorage(),
): boolean {
  if (validEndSize(size) === undefined) return false
  const { [kind]: _old, ...others } = readLeaderEndSizes(storage)
  writeDefaults(storage, { leaderEndSizes: size === null ? others : { ...others, [kind]: size } })
  return true
}

/** Remembers `style` for `kind`; an invalid style is not stored. Other kinds are kept. */
export function rememberMarkupStyle(
  kind: PdfMarkupKind,
  style: PdfMarkupStyle,
  storage: Pick<Storage, 'getItem' | 'setItem'> = browserStorage(),
): boolean {
  if (styleErrors(style, kind, 'A remembered style').length) return false
  writeDefaults(storage, {
    styles: { ...readMarkupDefaults(storage), [kind]: structuredClone(style) },
  })
  return true
}

/** Remembers the look of the next link (LK11); the remembered styles are kept. */
export function rememberLinkLook(
  look: PdfLinkLook,
  storage: Pick<Storage, 'getItem' | 'setItem'> = browserStorage(),
): void {
  writeDefaults(storage, { linkLook: { appearance: look.appearance, hover: look.hover } })
}
