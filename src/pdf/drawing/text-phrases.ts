/**
 * Text runs joined into phrases for reading drawings as data (improvement plan IM-6): pdf.js gives
 * a dimension string or a level tag as one run or as several ("31' - 0"", or "6" and "1/2""), so the
 * readers work on phrases: consecutive runs on one baseline, in one direction and size, with no
 * gap wider than a word space. Page millimetres, y up, as the runs.
 */
import type { Point2 } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import type { PdfTextRun } from '../../integrations/pdf/text'
import { boxCenter, boxContains } from './frame'

/** One phrase: its text, its baseline from `start` to `end`, its direction and its height. */
export interface TextPhrase {
  text: string
  start: Point2
  end: Point2
  /** Unit vector along the baseline (reading direction). */
  dir: Point2
  /** The reading direction, degrees counterclockwise in [0, 360). */
  angleDeg: number
  /** Unit vector of the text's up direction. */
  up: Point2
  /** Font height, page mm. */
  height: number
  box: PdfBox
  /** The indices of its runs in the runs given. */
  runs: number[]
}

/** The phrase's middle, half its height above the baseline. */
export function phraseCentre(phrase: TextPhrase): Point2 {
  const k = phrase.height * 0.35
  return {
    x: (phrase.start.x + phrase.end.x) / 2 + phrase.up.x * k,
    y: (phrase.start.y + phrase.end.y) / 2 + phrase.up.y * k,
  }
}

/**
 * The reading direction of a run: its angle from the text matrix, else from its baseline, else from
 * its up direction when it has no length.
 */
function runDir(run: PdfTextRun): Point2 {
  if (run.angleDeg !== undefined) {
    const a = (run.angleDeg * Math.PI) / 180
    return { x: Math.cos(a), y: Math.sin(a) }
  }
  const dx = run.endMm.x - run.startMm.x
  const dy = run.endMm.y - run.startMm.y
  const len = Math.hypot(dx, dy)
  if (len > 1e-9) return { x: dx / len, y: dy / len }
  const h = Math.hypot(run.upMm.x, run.upMm.y) || 1
  return { x: run.upMm.y / h, y: -run.upMm.x / h }
}

/** Two directions this close (cosine) are one. */
const SAME_DIRECTION = Math.cos((3 * Math.PI) / 180)

/**
 * The runs joined into phrases, in reading order. With `box`, only runs whose box centre lies in it.
 * A run joins the phrase before it when it continues its baseline (offset at most a quarter of the
 * height), in the same direction and about the same size, starting at most `gap` heights after it.
 */
export function textPhrases(
  runs: readonly PdfTextRun[],
  options: { box?: PdfBox; gap?: number } = {},
): TextPhrase[] {
  const gap = options.gap ?? 0.6
  const phrases: TextPhrase[] = []
  let current: TextPhrase | null = null
  runs.forEach((run, index) => {
    const text = run.text
    if (!text.trim()) return
    if (options.box && !boxContains(options.box, boxCenter(run.boxMm))) return
    const dir = runDir(run)
    const height = Math.hypot(run.upMm.x, run.upMm.y)
    if (!(height > 0)) return
    const up = { x: run.upMm.x / height, y: run.upMm.y / height }
    if (current) {
      const c: TextPhrase = current
      const dx = run.startMm.x - c.end.x
      const dy = run.startMm.y - c.end.y
      const ahead = dx * c.dir.x + dy * c.dir.y
      const aside = Math.abs(dx * c.up.x + dy * c.up.y)
      if (
        dir.x * c.dir.x + dir.y * c.dir.y > SAME_DIRECTION &&
        Math.abs(height - c.height) < 0.25 * c.height &&
        aside < 0.25 * c.height &&
        ahead > -0.3 * c.height &&
        ahead < gap * c.height
      ) {
        const spaced = ahead > 0.15 * c.height && !c.text.endsWith(' ') && !text.startsWith(' ')
        c.text += spaced ? ` ${text}` : text
        c.end = { ...run.endMm }
        c.box = {
          minX: Math.min(c.box.minX, run.boxMm.minX),
          minY: Math.min(c.box.minY, run.boxMm.minY),
          maxX: Math.max(c.box.maxX, run.boxMm.maxX),
          maxY: Math.max(c.box.maxY, run.boxMm.maxY),
        }
        c.runs.push(index)
        return
      }
    }
    current = {
      text,
      start: { ...run.startMm },
      end: { ...run.endMm },
      dir,
      angleDeg:
        run.angleDeg ??
        (((Math.round((Math.atan2(dir.y, dir.x) * 1800) / Math.PI) / 10) % 360) + 360) % 360,
      up,
      height,
      box: { ...run.boxMm },
      runs: [index],
    }
    phrases.push(current)
  })
  for (const phrase of phrases) phrase.text = phrase.text.replace(/\s+/g, ' ').trim()
  return phrases
}

/** Words a note's length runs on into ("+4' MIN.", "2'-0" ABOVE", "+4 FEET"), never a tag's. */
const LENGTH_RUNS_ON =
  /^(?:FEET|FOOT|FT|INCH(?:ES)?|IN|MIN(?:IMUM)?|MAX(?:IMUM)?|ABOVE|BELOW|HIGH|DEEP|WIDE|LONG|CLEAR|CLR|A\.?F\.?F|FROM|TO|OF|AND|OR|BETWEEN)\b/i

/** The last word of a sentence going on ("… STEPS DOWN TO", "… AT"). */
const SENTENCE_GOES_ON =
  /\b(?:AT|TO|OF|BY|WITH|FROM|THE|A|AN|AND|OR|IS|ARE|BE|FOR|ON|INTO|ABOVE|BELOW|APPROX(?:IMATELY)?|MIN|MAX|DOWN|UP)\.?:?$/i

/**
 * Whether `text` reads as a note's sentence rather than a label: more than six words, a numbered
 * or headed note ("3. PROVIDE …", "NOTE: …"), a comma or semicolon, or a last word that leads on
 * ("SLAB STEPS DOWN TO").
 */
export function isNoteSentence(text: string): boolean {
  const t = text.trim()
  return (
    t.split(/\s+/).filter((word) => /[A-Z0-9]/i.test(word)).length > 6 ||
    /^\(?\d{1,2}[.)]\s/.test(t) ||
    /^NOTES?\b/i.test(t) ||
    /[,;]/.test(t) ||
    SENTENCE_GOES_ON.test(t)
  )
}

/**
 * Whether `phrase` (a length, say) is a piece of a note's sentence on its line: the phrase right
 * after it runs on with a unit or qualifier ("MIN.", "FEET", "ABOVE"), or the phrase right before
 * it reads as a sentence (`isNoteSentence`). Within three text heights along the same baseline.
 */
export function inNoteSentence(phrase: TextPhrase, phrases: readonly TextPhrase[]): boolean {
  const { dir, up, height: h } = phrase
  const along0 = phrase.start.x * dir.x + phrase.start.y * dir.y
  const along1 = phrase.end.x * dir.x + phrase.end.y * dir.y
  const base = phrase.start.x * up.x + phrase.start.y * up.y
  for (const p of phrases) {
    if (p === phrase || p.dir.x * dir.x + p.dir.y * dir.y < 0.99) continue
    if (Math.abs(p.start.x * up.x + p.start.y * up.y - base) > 0.3 * h) continue
    const after = p.start.x * dir.x + p.start.y * dir.y - along1
    if (after > -0.2 * h && after < 3 * h && LENGTH_RUNS_ON.test(p.text)) return true
    const before = along0 - (p.end.x * dir.x + p.end.y * dir.y)
    if (before > -0.2 * h && before < 3 * h && isNoteSentence(p.text)) return true
  }
  return false
}
