/**
 * Spec references on drawings: a MasterFormat section number written on a sheet ("SEE SPEC 09 21
 * 16", "SECTION 092116", "07 92 00", "09 21 16.13") is a candidate of the raw callouts pass,
 * resolved only against the register's spec sections (`kind: 'spec'`, `specSections` in
 * `src/pdf/intake/volume.ts`) with that number. A dimension, a phone number or a date shaped like
 * one names no section of the register and stays no link. Pure.
 *
 * - **The written forms:** three groups of two digits, all parted by one space (or two) or none,
 *   with a level two suffix `.NN` maybe: `NN NN NN`, `NNNNNN`, `NN NN NN.NN`, `NNNNNN.NN`. Alone or
 *   after "Section", "Spec" or "See" (the word before is not read: it changes nothing). Not inside
 *   a longer run of digits, letters or joiners.
 * - **The number** is stored as the register stores it (`normalizeSectionNumber`: the digits,
 *   "092116", "092116.13"). "09 21 16.13" names section 092116.13 when the register has it, else
 *   falls back to 092116; "09 21 16" never names a level two section (092116.13) alone.
 */

/** A section number in a line: where it is, and its number as the register stores it. */
export interface SpecCandidate {
  /** "092116" or "092116.13". */
  section: string
  start: number
  end: number
}

/**
 * Groups: 1, 2, 3 the three pairs, with the separators in between (`a`, `b`); 4 the level two
 * suffix. Not after a letter, digit or joiner; not before one (a sentence's full stop or comma
 * after the number is fine).
 */
const SECTION =
  /(?<![\p{L}\p{N}.,/:\-_])(\d{2})( {1,2}|)(\d{2})( {1,2}|)(\d{2})(?:\.(\d{2}))?(?![\p{L}\p{N}/:_])(?![.,\-]\d)/gu

/** The section numbers written in `text` (see the file comment), in order. */
export function specCandidates(text: string): SpecCandidate[] {
  const out: SpecCandidate[] = []
  for (const hit of text.matchAll(SECTION)) {
    const [, a, first, b, second, c, suffix] = hit
    // Both pairs parted alike: "09 21 16" or "092116", not "09 2116".
    if (!first !== !second) continue
    out.push({
      section: `${a}${b}${c}${suffix ? `.${suffix}` : ''}`,
      start: hit.index,
      end: hit.index + hit[0].length,
    })
  }
  return out
}

/** A section number as the register stores it and candidates are looked up: its digits. */
export const specSectionKey = (number: string): string => number.replace(/\s+/g, '')

/** The section the candidate `section` falls back to: "092116" of "092116.13"; else null. */
export const parentSection = (section: string): string | null => {
  const dot = section.indexOf('.')
  return dot > 0 ? section.slice(0, dot) : null
}

/** A section number as written on a sheet: "09 21 16" of "092116", "09 21 16.13" of "092116.13". */
export function sectionText(number: string): string {
  const found = /^(\d{2})(\d{2})(\d{2})(\.\d{2})?$/.exec(specSectionKey(number))
  return found ? `${found[1]} ${found[2]} ${found[3]}${found[4] ?? ''}` : number
}

/** A spec section as a link target is shown: "Spec 09 21 16 Gypsum Board". */
export const specLabel = (number: string, title?: string | null): string =>
  `Spec ${sectionText(number)}${title?.trim() ? ` ${title.trim()}` : ''}`
