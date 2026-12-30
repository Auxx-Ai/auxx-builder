/**
 * Markup group commands (PDF-4 brief, P4-f): Group, Ungroup, rename, and the rules that keep groups
 * right when markups are copied, rotated or deleted. Each command is one atomic `PdfHistory` step,
 * refused whole with its reason. The saved shape is `model/group.ts`.
 *
 * - **Selection units** (`group-rules.ts`): a click selects a markup's top-level group as one.
 *   Every command below works on markup ids, so a selected group is simply all of its markups.
 * - **Group** puts the selection's units into one new group named "Group" (Bluebeam's default):
 *   the units are the outermost groups the selection holds whole, else single markups, below the
 *   deepest group that holds every selected markup; the new group sits in that group. Two units or
 *   more, all on one page, none locked.
 * - **Ungroup** dissolves the outermost groups the selection holds whole, one level: their markups
 *   and groups move to their parent group (or to none).
 * - Copy, Rotate and Delete keep groups right through `group-rules.ts` and `reconcile.ts`.
 * - A group change is not an edit of the markup (`imported.editedSinceImport` stays false; the
 *   funnel in `reconcile.ts` leaves `groupId` out) and does not touch `modifiedAt`.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument } from '../model/document'
import { DEFAULT_MARKUP_GROUP_NAME, pruneEmptyGroups } from '../model/group'
import { createPdfGroupIndex, type PdfGroupIndex, wholeGroupsOf } from './group-rules'
import { type PdfCommandResult, type PdfHistory, runPdfCommand } from './history'
import {
  findOrRefuse,
  type MarkupCommandOptions,
  markupCommandId,
  markupsById,
  refuse,
  refuseLocked,
} from './markups'

export const GROUP_REFUSALS = Object.freeze({
  tooFew: 'Select two or more markups or groups to group.',
  pages: 'Markups on different pages cannot be grouped.',
  noGroup: 'The selection holds no group.',
  gone: 'The markup group no longer exists.',
})

// ── Group ────────────────────────────────────────────────────────────────────────────────────

/** The deepest group holding every one of `ids`, or null (some are in no common group). */
function commonGroup(index: PdfGroupIndex, ids: readonly string[]): string | null {
  let common: readonly string[] | null = null
  for (const id of ids) {
    const groupId = index.groupOf.get(id)
    const chain = groupId ? index.ancestry(groupId) : []
    if (!common) common = chain
    else {
      const have = new Set(chain)
      common = common.filter((group) => have.has(group))
    }
    if (!common.length) return null
  }
  return common?.[0] ?? null
}

/**
 * Groups the markups with `ids` (see the file's notes for the units). The new group's id comes
 * through `onGrouped`, so the caller can keep it selected.
 */
export function groupMarkupsMutation(
  ids: readonly string[],
  options?: MarkupCommandOptions & { name?: string; onGrouped?: (groupId: string) => void },
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const markups = markupsById(candidate, ids)
    refuseLocked(markups)
    const pageId = markups[0].pageId
    if (markups.some((markup) => markup.pageId !== pageId)) refuse(GROUP_REFUSALS.pages)
    const records = candidate.records
    const index = createPdfGroupIndex(records)
    const memberIds = markups.map((markup) => markup.id)
    const scope = commonGroup(index, memberIds)
    // Units below the scope: whole groups (outermost under the scope), else single markups.
    const selected = new Set(memberIds)
    const unitGroups: string[] = []
    const looseIds: string[] = []
    for (const id of memberIds) {
      const groupId = index.groupOf.get(id)
      const chain = groupId ? index.ancestry(groupId) : []
      const below = scope ? chain.slice(0, chain.indexOf(scope)) : chain
      let outer: string | null = null
      for (const group of below)
        if (index.markupIds(group).every((member) => selected.has(member))) outer = group
      if (!outer) looseIds.push(id)
      else if (!unitGroups.includes(outer)) unitGroups.push(outer)
    }
    if (unitGroups.length + looseIds.length < 2) refuse(GROUP_REFUSALS.tooFew)
    const groupId = markupCommandId(options)
    const name = options?.name?.trim() || DEFAULT_MARKUP_GROUP_NAME
    records.groups.push({
      id: groupId,
      pageId,
      name,
      ...(scope ? { parentGroupId: scope } : {}),
      rotationDeg: 0,
    })
    for (const group of records.groups)
      if (unitGroups.includes(group.id)) group.parentGroupId = groupId
    const loose = new Set(looseIds)
    for (const markup of records.markups) if (loose.has(markup.id)) markup.groupId = groupId
    records.groups = pruneEmptyGroups(records)
    options?.onGrouped?.(groupId)
  }
}

export function groupPdfMarkups(
  history: PdfHistory,
  ids: readonly string[],
  options?: MarkupCommandOptions & { name?: string },
): { result: PdfCommandResult; groupId: string | null } {
  let made: string | null = null
  const result = runPdfCommand(
    history,
    groupMarkupsMutation(ids, { ...options, onGrouped: (id) => (made = id) }),
  )
  return { result, groupId: result.status === 'committed' ? made : null }
}

// ── Ungroup ──────────────────────────────────────────────────────────────────────────────────

/** Dissolves the outermost groups the selection `ids` holds whole, one level. */
export function ungroupMarkupsMutation(ids: readonly string[]): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const markups = markupsById(candidate, ids)
    refuseLocked(markups)
    const records = candidate.records
    const { groupIds } = wholeGroupsOf(records, ids, createPdfGroupIndex(records))
    if (!groupIds.length) refuse(GROUP_REFUSALS.noGroup)
    const dissolved = new Map(
      groupIds.map((id) => [id, records.groups.find((group) => group.id === id)?.parentGroupId]),
    )
    for (const markup of records.markups) {
      if (!markup.groupId || !dissolved.has(markup.groupId)) continue
      const parent = dissolved.get(markup.groupId)
      if (parent) markup.groupId = parent
      else delete markup.groupId
    }
    records.groups = records.groups.filter((group) => !dissolved.has(group.id))
    for (const group of records.groups) {
      if (!group.parentGroupId || !dissolved.has(group.parentGroupId)) continue
      const parent = dissolved.get(group.parentGroupId)
      if (parent) group.parentGroupId = parent
      else delete group.parentGroupId
    }
  }
}

export function ungroupPdfMarkups(history: PdfHistory, ids: readonly string[]): PdfCommandResult {
  return runPdfCommand(history, ungroupMarkupsMutation(ids))
}

// ── Rename ───────────────────────────────────────────────────────────────────────────────────

/** Renames a group; a blank name becomes "Group". Names need not be unique (Bluebeam's). */
export function renameGroupMutation(groupId: string, name: string): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const group = findOrRefuse(candidate.records.groups, groupId, GROUP_REFUSALS.gone)
    const ids = groupMarkupIdsOf(candidate, groupId)
    refuseLocked(candidate.records.markups.filter((markup) => ids.has(markup.id)))
    group.name = name.trim() || DEFAULT_MARKUP_GROUP_NAME
  }
}

export function renamePdfMarkupGroup(
  history: PdfHistory,
  groupId: string,
  name: string,
): PdfCommandResult {
  return runPdfCommand(history, renameGroupMutation(groupId, name))
}

const groupMarkupIdsOf = (document: PdfDocument, groupId: string) =>
  new Set(createPdfGroupIndex(document.records).markupIds(groupId))
