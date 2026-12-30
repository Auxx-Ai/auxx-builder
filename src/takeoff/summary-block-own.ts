/**
 * A person's own summary block over a tab (the block's twin of the sheet's own columns): the set it
 * splits by and the work items they left out or brought back, kept in this browser under the tab,
 * over the tab's default in its cost book (`TakeoffTemplateSummaryBlock`). Save as this tab's
 * default writes it to the book (`setBlockFromSheet`); Reset drops it. Work items go by the book's
 * member id, as the template's do.
 */
import type { TakeoffTemplateSummaryBlock } from './contract/template'
import { blockShows } from './contract/template-edits'

export interface OwnSummaryBlock {
  /** The name of the set it splits by; absent: the tab's default. */
  set?: string
  /** Member ids left out though the default shows them. */
  out?: readonly string[]
  /** Member ids brought back though the default leaves them out. */
  in?: readonly string[]
}

export const NO_OWN_BLOCK: OwnSummaryBlock = Object.freeze({})

/** Where tab `elementId`'s own block is kept, beside its own columns. */
export const ownBlockKey = (elementId: string) => `auxx:takeoff:workbook:${elementId}:summary-block`

const ids = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []

/** The block without what says nothing: an empty list, no set. */
function cleaned(own: OwnSummaryBlock): OwnSummaryBlock {
  return {
    ...(own.set ? { set: own.set } : {}),
    ...(own.out?.length ? { out: own.out } : {}),
    ...(own.in?.length ? { in: own.in } : {}),
  }
}

/** A stored block, whatever was stored: what is not a name or an id is dropped. */
export function parseOwnBlock(value: unknown): OwnSummaryBlock {
  if (!value || typeof value !== 'object') return NO_OWN_BLOCK
  const held = value as Record<string, unknown>
  return cleaned({
    ...(typeof held.set === 'string' && held.set.trim() ? { set: held.set } : {}),
    out: ids(held.out),
    in: ids(held.in),
  })
}

/** Whether the person's block differs from the tab's default. */
export const hasOwnBlock = (own: OwnSummaryBlock) =>
  !!own.set || !!own.out?.length || !!own.in?.length

/** Whether the block shows member `memberId`: the person's word, else the tab's default. */
export function blockShowsItem(
  block: TakeoffTemplateSummaryBlock,
  own: OwnSummaryBlock,
  memberId: string | undefined,
): boolean {
  if (!memberId) return true
  if (own.out?.includes(memberId)) return false
  if (own.in?.includes(memberId)) return true
  return blockShows(block, memberId)
}

/** The person's block with member `memberId` shown or left out; the default's answer is no word. */
export function withItemShown(
  block: TakeoffTemplateSummaryBlock,
  own: OwnSummaryBlock,
  memberId: string,
  shown: boolean,
): OwnSummaryBlock {
  const out = (own.out ?? []).filter((id) => id !== memberId)
  const back = (own.in ?? []).filter((id) => id !== memberId)
  if (shown !== blockShows(block, memberId)) (shown ? back : out).push(memberId)
  return cleaned({ ...own, out, in: back })
}

/** The person's block splitting by `set`; the default's own set, or none, is no word. */
export function withSet(own: OwnSummaryBlock, set: string | null): OwnSummaryBlock {
  return cleaned({ ...own, set: set ?? undefined })
}
