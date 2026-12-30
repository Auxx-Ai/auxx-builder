/**
 * Visual Search tags: text inside a template is a tag, not shape. The template's text becomes a
 * pattern by character class ("D1" → a letter and digits, "F-3a" → a letter, a dash, digits and a
 * small letter) with its place relative to the centroid; each hit reads the text inside its posed
 * outline. Text that fits the pattern is the hit's mark (the count point's `marks`); text that does
 * not, or no text where the template had some, lowers the hit to Review with "Different tag". Tags
 * split the count, they do not filter it; the literal filter (Togal's behaviour) is off by default.
 * Pure: text runs and poses in page mm in, patterns, marks and hits out.
 */
import { PDF_VISUAL_SEARCH } from '../../config/pdf-policy'
import { locatePointInPolygon, type Point2 } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import type { PdfTextRun } from '../../integrations/pdf/text'
import { boxCenter } from '../drawing/frame'
import { type TextPhrase, textPhrases } from '../drawing/text-phrases'
import type {
  VisualHit,
  VisualPageResult,
  VisualPose,
  VisualTagPattern,
  VisualTemplate,
} from './model'

/** A tag's text as compared: whitespace collapsed to one space, trimmed. */
export const normalizeTag = (text: string): string => text.replace(/\s+/g, ' ').trim()

const escapeChar = (char: string) => char.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')

/**
 * A regular expression source matching text of the same shape as `literal` by character class:
 * capitals as `[A-Z]` and small letters as `[a-z]` (as many as written), digits as `\d+` (D1 to
 * D12), spaces as `\s*`, anything else as itself. Anchored at both ends.
 */
export function tagPatternSource(literal: string): string {
  const text = normalizeTag(literal)
  let out = ''
  let i = 0
  while (i < text.length) {
    const char = text[i]
    const classOf = (c: string) =>
      /[A-Z]/.test(c)
        ? 'upper'
        : /[a-z]/.test(c)
          ? 'lower'
          : /\d/.test(c)
            ? 'digit'
            : c === ' '
              ? 'space'
              : null
    const kind = classOf(char)
    if (!kind) {
      out += escapeChar(char)
      i += 1
      continue
    }
    let n = 1
    while (i + n < text.length && classOf(text[i + n]) === kind) n += 1
    if (kind === 'digit') out += '\\d+'
    else if (kind === 'space') out += '\\s*'
    else out += `${kind === 'upper' ? '[A-Z]' : '[a-z]'}${n > 1 ? `{${n}}` : ''}`
    i += n
  }
  return `^${out}$`
}

/** Whether `text` fits the tag pattern (compared normalized). */
export function fitsTag(tag: Pick<VisualTagPattern, 'pattern'>, text: string): boolean {
  try {
    return new RegExp(tag.pattern).test(normalizeTag(text))
  } catch {
    return false
  }
}

const unionBox = (boxes: readonly PdfBox[]): PdfBox => ({
  minX: Math.min(...boxes.map((box) => box.minX)),
  minY: Math.min(...boxes.map((box) => box.minY)),
  maxX: Math.max(...boxes.map((box) => box.maxX)),
  maxY: Math.max(...boxes.map((box) => box.maxY)),
})

/**
 * Phrases in reading order: lines from the top down across the first phrase's own up direction
 * (a turned symbol's text reads along its turn), then along it.
 */
function readingOrder(phrases: readonly TextPhrase[]): TextPhrase[] {
  if (phrases.length < 2) return [...phrases]
  const { up, dir } = phrases[0]
  const height = phrases[0].height || 1
  const across = (p: TextPhrase) => {
    const c = boxCenter(p.box)
    return c.x * up.x + c.y * up.y
  }
  const along = (p: TextPhrase) => {
    const c = boxCenter(p.box)
    return c.x * dir.x + c.y * dir.y
  }
  return [...phrases].sort((a, b) => {
    const line = across(b) - across(a)
    return Math.abs(line) > height / 2 ? line : along(a) - along(b)
  })
}

const joinPhrases = (phrases: readonly TextPhrase[]) =>
  normalizeTag(
    readingOrder(phrases)
      .map((p) => p.text)
      .join(' '),
  )

/**
 * The tag of a template (P6): `runs` are the text runs inside the template's box, `centroid` the
 * template's length-weighted centroid (page mm). The runs joined in reading order are the literal;
 * the offset is the text's centre from the centroid, template mm (unturned). Null without text.
 */
export function tagPatternOf(
  runs: readonly PdfTextRun[],
  centroid: Point2,
): VisualTagPattern | null {
  const phrases = textPhrases(runs, { gap: PDF_VISUAL_SEARCH.tags.joinGapHeights })
  const literal = joinPhrases(phrases)
  if (!literal) return null
  const centre = boxCenter(unionBox(phrases.map((p) => p.box)))
  const first = readingOrder(phrases)[0]
  return {
    literal,
    pattern: tagPatternSource(literal),
    offset: { x: centre.x - centroid.x, y: centre.y - centroid.y },
    heightMm: Math.max(...phrases.map((p) => p.height)),
    angle: Math.atan2(first.dir.y, first.dir.x),
  }
}

/**
 * The tag's shape as the Only switch's placeholder shows it: capitals as `A`, small letters as `a`,
 * digits as `0`, anything else as written ("FS2-3" → "AA0-0").
 */
export const tagPlaceholder = (literal: string): string =>
  normalizeTag(literal).replace(/[A-Z]/g, 'A').replace(/[a-z]/g, 'a').replace(/\d/g, '0')

/** The tags of a literal filter (`VisualSearchOptions.tagLiteral`): split at commas, normalized. */
export const tagLiteralsOf = (literal: string | null | undefined): string[] => [
  ...new Set(
    (literal ?? '')
      .split(',')
      .map(normalizeTag)
      .filter((tag) => tag),
  ),
]

/** A template point (mm around the centroid) on the page under `pose`: mirror, scale, turn, move. */
export function posePoint(pose: VisualPose, p: Point2): Point2 {
  const x = (pose.mirrored ? -p.x : p.x) * pose.scale
  const y = p.y * pose.scale
  const cos = Math.cos(pose.rotation)
  const sin = Math.sin(pose.rotation)
  return { x: pose.x + x * cos - y * sin, y: pose.y + x * sin + y * cos }
}

/** What a hit's text says (`readMark`). */
export interface VisualMarkReading {
  /** The text read as the mark, normalized; '' when there was none. */
  mark: string
  /** It fits the template's tag pattern (always, for a template without a tag). */
  fits: boolean
  /** Text was found inside the hit. */
  found: boolean
}

/**
 * The text inside a hit (P10): runs whose centre lies inside the posed outline (or, without one,
 * within the template's radius), joined into phrases. A phrase that fits the template's pattern is
 * the mark, the one nearest the tag's posed place first; else the phrases together; else the
 * nearest phrase, as a mark that does not fit. A template without a tag reads nothing.
 */
export function readMark(
  runs: readonly PdfTextRun[],
  hit: Pick<VisualHit, 'pose' | 'outlineMm'>,
  template: Pick<VisualTemplate, 'tag' | 'radiusMm'>,
): VisualMarkReading {
  const tag = template.tag
  if (!tag) return { mark: '', fits: true, found: false }
  const { pose, outlineMm } = hit
  const slack = PDF_VISUAL_SEARCH.tags.outlineSlackMm
  const radius = template.radiusMm * pose.scale * PDF_VISUAL_SEARCH.tags.radiusShare + slack
  const bounds: PdfBox =
    outlineMm.length >= 3
      ? {
          minX: Math.min(...outlineMm.map((p) => p.x)) - slack,
          minY: Math.min(...outlineMm.map((p) => p.y)) - slack,
          maxX: Math.max(...outlineMm.map((p) => p.x)) + slack,
          maxY: Math.max(...outlineMm.map((p) => p.y)) + slack,
        }
      : {
          minX: pose.x - radius,
          minY: pose.y - radius,
          maxX: pose.x + radius,
          maxY: pose.y + radius,
        }
  const inside = (p: Point2) =>
    outlineMm.length >= 3
      ? locatePointInPolygon(p, outlineMm, slack) !== 'outside'
      : Math.hypot(p.x - pose.x, p.y - pose.y) <= radius
  const held = runs.filter((run) => {
    const c = boxCenter(run.boxMm)
    return (
      c.x >= bounds.minX &&
      c.x <= bounds.maxX &&
      c.y >= bounds.minY &&
      c.y <= bounds.maxY &&
      inside(c)
    )
  })
  const phrases = textPhrases(held, { gap: PDF_VISUAL_SEARCH.tags.joinGapHeights })
  if (!phrases.length) return { mark: '', fits: false, found: false }
  const at = posePoint(pose, tag.offset)
  const distance = (p: TextPhrase) => {
    const c = boxCenter(p.box)
    return Math.hypot(c.x - at.x, c.y - at.y)
  }
  const nearest = [...phrases].sort((a, b) => distance(a) - distance(b))
  const fitting = nearest.find((p) => fitsTag(tag, p.text))
  if (fitting) return { mark: normalizeTag(fitting.text), fits: true, found: true }
  const together = joinPhrases(phrases)
  if (phrases.length > 1 && fitsTag(tag, together))
    return { mark: together, fits: true, found: true }
  return { mark: normalizeTag(nearest[0].text), fits: false, found: true }
}

/**
 * The hit with its mark (P10): a reading that does not fit lowers it to Review with "Different
 * tag" (a hit already in Review keeps its band). The hit is not changed in place.
 */
export function withMark(hit: VisualHit, reading: VisualMarkReading): VisualHit {
  if (reading.fits) return { ...hit, mark: reading.mark }
  const notes = hit.notes ?? []
  return {
    ...hit,
    mark: reading.mark,
    band: 'review',
    notes: notes.includes('different-tag') ? notes : [...notes, 'different-tag'],
  }
}

/** Every hit of a page with its mark read from the page's runs (`readMark`, `withMark`). */
export function markHits(
  runs: readonly PdfTextRun[],
  hits: readonly VisualHit[],
  template: Pick<VisualTemplate, 'tag' | 'radiusMm'>,
): VisualHit[] {
  if (!template.tag) return hits.map((hit) => ({ ...hit, mark: hit.mark ?? '' }))
  return hits.map((hit) => withMark(hit, readMark(runs, hit, template)))
}

/**
 * Whether a mark passes the literal filter `literal` (one tag or several, `tagLiteralsOf`; any
 * case, spaces collapsed); every mark passes without one.
 */
export function passesTagLiteral(mark: string | undefined, literal: string | null | undefined) {
  const wanted = tagLiteralsOf(literal).map((tag) => tag.toLocaleLowerCase())
  return !wanted.length || wanted.includes(normalizeTag(mark ?? '').toLocaleLowerCase())
}

/**
 * The literal filter (Togal's behaviour, P6; off by default): with `literal` set, only hits whose
 * mark is one of its tags. Without it, every hit.
 */
export function filterByTagLiteral<T extends Pick<VisualHit, 'mark'>>(
  hits: readonly T[],
  literal: string | null | undefined,
): T[] {
  return hits.filter((hit) => passesTagLiteral(hit.mark, literal))
}

/**
 * The Only switch on a page already searched: hits whose mark does not pass `literal` are Not
 * counted with reason `other-tag` (a hit already Not counted keeps its reason), so the switch
 * changes the results without a new search. The page itself when nothing changes.
 */
export function excludeOtherTags(
  page: VisualPageResult,
  literal: string | null | undefined,
): VisualPageResult {
  if (!tagLiteralsOf(literal).length) return page
  let changed = false
  const hits = page.hits.map((hit) => {
    if (hit.excluded || passesTagLiteral(hit.mark, literal)) return hit
    changed = true
    return { ...hit, excluded: 'other-tag' as const }
  })
  return changed ? { ...page, hits } : page
}
