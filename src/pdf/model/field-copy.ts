/**
 * One markup read as one copy: the value of the system Levels field a copy names (`{ [fieldId]:
 * 'L3' }`), whatever level gives the field, is that one value alone. Beside the resolver, so what
 * the geometry reads (`measure/chain.ts`) can tell the copy too. Pure.
 */
import type { PdfMarkup } from './markup'

/** Where a markup read as one copy (`markupAsFieldCopy`) keeps the copy. */
const FIELD_COPY = Symbol('fieldCopy')

const held = (markup: PdfMarkup) =>
  (markup as { [FIELD_COPY]?: { copy: Readonly<Record<string, string>>; of: PdfMarkup } })[
    FIELD_COPY
  ]

/** What `markup` is a copy of and which copy; undefined for a markup read whole. */
export const copiedOf = held

/**
 * `markup` read as one copy (F11): what it brings is the copy's own and not the first level's.
 * `markup` itself for no copy. Stream G's `markupAsCopy` (`repeat.ts`) is this.
 */
export function markupAsFieldCopy(
  markup: PdfMarkup,
  copy: Readonly<Record<string, string>> | undefined,
): PdfMarkup {
  if (!copy || !Object.keys(copy).length) return markup
  // The markup itself rides along, so what is measured of it is measured once (`measureValue`).
  const of = held(markup)?.of ?? markup
  return Object.assign({ ...of }, { [FIELD_COPY]: { copy, of } }) as PdfMarkup
}

/** The copy `markup` is read as (`markupAsFieldCopy`); undefined: every value it holds. */
export const fieldCopyOf = (markup: PdfMarkup): Readonly<Record<string, string>> | undefined =>
  held(markup)?.copy
