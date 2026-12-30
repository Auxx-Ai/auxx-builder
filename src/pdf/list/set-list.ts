/**
 * The set-wide Markups List (PDF-5 plan; P5-m): the entries of every member of the active set, the
 * filter across documents, and edits split into one command per member document, each run through
 * that document's own history (one undo step per member touched).
 *
 * A row is named by its document and markup (`setListRowId`): markup ids are unique within a
 * document only. Statuses, layers, measurement types, pages and custom columns are each
 * document's own, so across a set they are told apart by name (a page by its label): the filter
 * names what its ids name in any member, a Status or Layer edit picks by name and finds each
 * document's own, and a custom column is the member's column of the same name.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import { deleteMarkupsMutation } from '../commands/markups'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import type { SheetQuery } from '../store/types'
import type { PdfCustomColumn, PdfMarkupsListFilter } from '../model/markups-list'
import { MARKUP_KIND_NAMES, type MarkupsListEditableColumn } from './columns'
import { editMarkupsListCellMutation, editMarkupsListCustomCellMutation } from './commands'
import { formulaNameKey } from './custom-columns'
import {
  MARKUPS_LIST_FILTER_FACETS,
  type MarkupsListEntry,
  type MarkupsListFacetOption,
  type MarkupsListFilterFacet,
  matchesMarkupsListFilter,
} from './entries'

/**
 * A member of the active set as the list reads it, in set reading order: its markups through its
 * query (`PS-1` step 2: the set-wide list is a list over several queries), its setup from a
 * document.
 */
export interface MarkupsListSetMember {
  documentId: string
  /** The File column's text: the document's name. */
  name: string
  /** Every markup and page of the member (the open document's, or the saved one's). */
  query: SheetQuery
  /**
   * The member's setup only (statuses, layers, conditions, custom columns, zone sets): the open
   * document (live), or the saved one read from the library.
   */
  setup: PdfDocument
}

/** A row of the set-wide list: its document and markup. */
export const setListRowId = (documentId: string, markupId: string): string =>
  `${documentId} ${markupId}`

/** The document and markup of a set-wide row id; null for another id. */
export function parseSetListRowId(rowId: string): { documentId: string; markupId: string } | null {
  const at = rowId.indexOf(' ')
  return at > 0 ? { documentId: rowId.slice(0, at), markupId: rowId.slice(at + 1) } : null
}

/** `rowIds` by document, each document's markup ids in the order given. */
export function setListRowsByDocument(rowIds: readonly string[]): Map<string, string[]> {
  const byDocument = new Map<string, string[]>()
  for (const rowId of rowIds) {
    const parsed = parseSetListRowId(rowId)
    if (!parsed) continue
    const ids = byDocument.get(parsed.documentId)
    if (ids) ids.push(parsed.markupId)
    else byDocument.set(parsed.documentId, [parsed.markupId])
  }
  return byDocument
}

/**
 * How a member's markups' custom values are read by the ids of `columns` (the followed document's
 * custom columns): the member's column with the same name gives the value (`customValueIds`);
 * undefined: the same ids, values as saved.
 */
function customValueIdsByName(
  setup: PdfDocument,
  columns: readonly PdfCustomColumn[],
): ReadonlyMap<string, string> | undefined {
  const own = setup.records.markupsList.customColumns
  const map = new Map<string, string>()
  for (const column of columns) {
    const match = own.find((item) => formulaNameKey(item.name) === formulaNameKey(column.name))
    if (match) map.set(match.id, column.id)
  }
  // The same ids: values as saved (the followed document itself, or columns copied with their ids).
  if ([...map].every(([from, to]) => from === to)) return undefined
  return map
}

/**
 * Every member's markups as list entries, members in the order given, with the cells of
 * `customColumns`; the row ids and the File column's text are the member's.
 */
export function markupsListSetEntries(
  members: readonly MarkupsListSetMember[],
  customColumns: readonly PdfCustomColumn[],
): MarkupsListEntry[] {
  return members.flatMap((member, memberIndex) => {
    const customValueIds = customValueIdsByName(member.setup, customColumns)
    return member.query
      .listEntries({
        customColumns,
        ...(customValueIds ? { customValueIds } : {}),
      })
      .map(
        (entry): MarkupsListEntry => ({
          ...entry,
          rowId: setListRowId(member.documentId, entry.markup.id),
          memberIndex,
          file: member.name,
          haystack: `${entry.haystack}\n${member.name.toLowerCase()}`,
        }),
      )
  })
}

// ---------------------------------------------------------------------------------------------
// The filter across documents

/** The facets whose values are a document's ids, matched across a set by name. */
const NAMED_FACETS = ['typeIds', 'pageIds', 'statusIds', 'layerIds'] as const
type NamedFacet = (typeof NAMED_FACETS)[number]

const typeName = (name: string, kind: PdfMarkup['kind']) => `${name} (${MARKUP_KIND_NAMES[kind]})`

/** An entry's name in a named facet: its type, page label, status or layer as shown. */
function entryName(entry: MarkupsListEntry, facet: NamedFacet): string | null {
  switch (facet) {
    case 'typeIds':
      return entry.typeId ? typeName(entry.text.type, entry.markup.kind) : null
    case 'pageIds':
      return entry.text.page
    case 'statusIds':
      return entry.text.status
    case 'layerIds':
      return entry.text.layer
  }
}

/** Each named facet's id and name pairs over every member, in member and document order. */
function memberPairs(
  members: readonly MarkupsListSetMember[],
): Record<NamedFacet, [string, string][]> {
  const pairs: Record<NamedFacet, [string, string][]> = {
    typeIds: [],
    pageIds: [],
    statusIds: [],
    layerIds: [],
  }
  for (const { query, setup } of members) {
    for (const type of setup.records.measurementTypes)
      pairs.typeIds.push([type.id, typeName(type.name, type.kind)])
    for (const page of query.pages()) pairs.pageIds.push([page.id, page.label])
    for (const status of setup.markupStatuses) pairs.statusIds.push([status.id, status.name])
    for (const layer of setup.layers) pairs.layerIds.push([layer.id, layer.name])
  }
  return pairs
}

/**
 * Each named facet's names by id over every member. An id may name several things across
 * documents (seeded ids, pages of copied documents): it stands for each of them.
 */
function memberNames(
  members: readonly MarkupsListSetMember[],
  pairs = memberPairs(members),
): Record<NamedFacet, Map<string, Set<string>>> {
  const names = {} as Record<NamedFacet, Map<string, Set<string>>>
  for (const facet of NAMED_FACETS) {
    const byId = new Map<string, Set<string>>()
    for (const [id, name] of pairs[facet]) {
      const known = byId.get(id)
      if (known) known.add(name)
      else byId.set(id, new Set([name]))
    }
    names[facet] = byId
  }
  return names
}

/** The names the filter's ids stand for across a set, per named facet (`matchesSetListFilter`). */
export type SetListFilterNames = Readonly<Record<NamedFacet, ReadonlySet<string>>>

/** The names the filter's ids stand for in any member; an id no member has names nothing. */
export function setListFilterNames(
  members: readonly MarkupsListSetMember[],
  filter: PdfMarkupsListFilter,
): SetListFilterNames {
  const names = memberNames(members)
  const result = {} as Record<NamedFacet, ReadonlySet<string>>
  for (const facet of NAMED_FACETS)
    result[facet] = new Set(filter[facet].flatMap((id) => [...(names[facet].get(id) ?? [])]))
  return result
}

/**
 * Whether an entry passes the filter across a set: kinds, subjects, authors and the text as in one
 * document; types, pages, statuses and layers by the names their ids have (`setListFilterNames`).
 */
export function matchesSetListFilter(
  entry: MarkupsListEntry,
  filter: PdfMarkupsListFilter,
  names: SetListFilterNames,
): boolean {
  for (const facet of NAMED_FACETS) {
    if (!filter[facet].length) continue
    const name = entryName(entry, facet)
    if (name === null || !names[facet].has(name)) return false
  }
  return matchesMarkupsListFilter(entry, {
    ...filter,
    typeIds: [],
    pageIds: [],
    statusIds: [],
    layerIds: [],
    // Zone sets are per document: the set-wide list has no zone filter.
    zones: [],
  })
}

/**
 * The choices of each filter facet across a set: one per name, its value an id with that name (one
 * naming nothing else when there is one), in member order for pages, statuses and layers and by
 * name for the rest, plus a value the filter holds that no choice stands for, so it can be cleared.
 */
export function markupsListSetFacetOptions(
  members: readonly MarkupsListSetMember[],
  entries: readonly MarkupsListEntry[],
  filter: PdfMarkupsListFilter,
): Record<MarkupsListFilterFacet, MarkupsListFacetOption[]> {
  const byName = (options: MarkupsListFacetOption[]) =>
    options.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }))
  const unique = (values: Iterable<[string, string]>) =>
    [...new Map(values)].map(([value, label]) => ({ value, label }))
  const pairs = memberPairs(members)
  const names = memberNames(members, pairs)
  /** One option per name used by an entry, in member order. */
  const named = (facet: NamedFacet): MarkupsListFacetOption[] => {
    const used = new Set(entries.flatMap((entry) => entryName(entry, facet) ?? []))
    const options = new Map<string, string>()
    for (const [id, name] of pairs[facet]) {
      if (!used.has(name)) continue
      const chosen = options.get(name)
      // An id naming this only is preferred over one shared with other names.
      if (
        chosen === undefined ||
        (names[facet].get(chosen)!.size > 1 && names[facet].get(id)!.size === 1)
      )
        options.set(name, id)
    }
    return [...options].map(([label, value]) => ({ value, label }))
  }
  const result: Record<MarkupsListFilterFacet, MarkupsListFacetOption[]> = {
    kinds: byName(
      unique(
        entries.map((e) => [e.markup.kind, MARKUP_KIND_NAMES[e.markup.kind]] as [string, string]),
      ),
    ),
    subjects: byName(unique(entries.map((e) => [e.markup.subject, e.markup.subject]))),
    typeIds: byName(named('typeIds')),
    pageIds: named('pageIds'),
    statusIds: named('statusIds'),
    layerIds: named('layerIds'),
    authors: byName(unique(entries.map((e) => [e.markup.author, e.markup.author]))),
  }
  for (const facet of MARKUPS_LIST_FILTER_FACETS)
    for (const value of filter[facet]) {
      const options = result[facet]
      if (options.some((option) => option.value === value)) continue
      // An id with the name of a choice is that choice (another member's id, kept in the filter).
      const idNames = (NAMED_FACETS as readonly string[]).includes(facet)
        ? names[facet as NamedFacet].get(value)
        : undefined
      const name = idNames ? [...idNames][0] : undefined
      if (name !== undefined && options.some((option) => option.label === name)) continue
      options.push({ value, label: name ?? value })
    }
  return result
}

// ---------------------------------------------------------------------------------------------
// Edits, one command per member

/** One command on one member's document, run through that document's own history. */
export interface SetListMemberCommand {
  documentId: string
  /** The member's name, for its refusal. */
  name: string
  mutation: HistoryMutation<PdfDocument>
}

export interface SetListCommands {
  commands: SetListMemberCommand[]
  /** Members left out, with the reason (no status or layer of that name, no such column). */
  refusals: string[]
}

/**
 * One command per member with rows among `rowIds`, made by `make` from the member and its markup
 * ids (a string: that member is left out, refused for that reason).
 */
export function setListCommands(
  members: readonly MarkupsListSetMember[],
  rowIds: readonly string[],
  make: (
    member: MarkupsListSetMember,
    markupIds: readonly string[],
  ) => HistoryMutation<PdfDocument> | string,
): SetListCommands {
  const byDocument = setListRowsByDocument(rowIds)
  const commands: SetListMemberCommand[] = []
  const refusals: string[] = []
  for (const member of members) {
    const markupIds = byDocument.get(member.documentId)
    if (!markupIds) continue
    const made = make(member, markupIds)
    if (typeof made === 'string') refusals.push(made)
    else
      commands.push({
        documentId: member.documentId,
        name: member.name,
        mutation: made,
      })
  }
  return { commands, refusals }
}

/**
 * A cell edit of Status, Subject, Layer or Label across a set: Status and Layer `value`s are names
 * (`markupsListSetTable`'s choices), written as each member's status or layer of that name.
 */
export function setListCellCommands(
  members: readonly MarkupsListSetMember[],
  rowIds: readonly string[],
  column: MarkupsListEditableColumn,
  value: string,
): SetListCommands {
  return setListCommands(members, rowIds, (member, markupIds) => {
    if (column !== 'status' && column !== 'layer')
      return editMarkupsListCellMutation(markupIds, column, value)
    const { setup } = member
    const items = column === 'status' ? setup.markupStatuses : setup.layers
    const match = items.find((item) => item.name === value)
    if (!match)
      return `${member.name} has no ${column === 'status' ? 'markup status' : 'markup layer'} named ${value}.`
    return editMarkupsListCellMutation(markupIds, column, match.id)
  })
}

/**
 * A custom cell edit across a set: `column` is the followed document's; each member writes its own
 * column of the same name.
 */
export function setListCustomCellCommands(
  members: readonly MarkupsListSetMember[],
  rowIds: readonly string[],
  column: PdfCustomColumn,
  value: string,
): SetListCommands {
  return setListCommands(members, rowIds, (member, markupIds) => {
    const own = member.setup.records.markupsList.customColumns.find(
      (item) => formulaNameKey(item.name) === formulaNameKey(column.name),
    )
    if (!own) return `${member.name} has no custom column named ${column.name}.`
    return editMarkupsListCustomCellMutation(markupIds, own.id, value)
  })
}

/** Delete across a set: each member's markups among `rowIds`. */
export const setListDeleteCommands = (
  members: readonly MarkupsListSetMember[],
  rowIds: readonly string[],
): SetListCommands =>
  setListCommands(members, rowIds, (_, markupIds) => deleteMarkupsMutation(markupIds))

/** How the set-wide list runs its commands: on each member document's own history. */
export interface SetListRunHost {
  /** Makes a member's document ready for commands (opened without a tab); the refusal or null. */
  open(documentId: string): Promise<string | null>
  /** One command on the member's document, one undo step there; the refusal or null. */
  run(documentId: string, mutation: HistoryMutation<PdfDocument>): string | null
}

/**
 * Runs each member's command on its own document in turn (one undo step per member touched); the
 * refusals, each with the member's name. A member refused does not stop the others.
 */
export async function runSetListCommands(
  commands: readonly SetListMemberCommand[],
  host: SetListRunHost,
): Promise<string[]> {
  const refusals: string[] = []
  for (const command of commands) {
    const refusal =
      (await host.open(command.documentId)) ?? host.run(command.documentId, command.mutation)
    if (refusal) refusals.push(`${command.name}: ${refusal}`)
  }
  return refusals
}
