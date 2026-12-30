/**
 * The left panel's search across the active set (PDF-5 plan; P5-m): under the Set panel while the
 * panel's search field holds text, the text hits of every member grouped by member in set reading
 * order (`set-search.ts`). Members are searched one at a time and shown as each is done; a new
 * query cancels the search. An open member's text is read through its reader (shared with the
 * document's own search), another member's through the `pdf.text-scan` job over its file, kept for
 * the next query. A click on a hit shows it: on the page of the active tab, else the member opened
 * at the hit's page. The field's Match case and Whole word apply (`usePdfSearchOptions`); Include
 * earlier revisions does not (the project's current revisions only).
 */
import { isSupersededInRegister } from '../../persistence/project-register'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { SidebarIcon } from '../../ui/icons/sidebar-icon'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { PdfPageText, PdfReader } from '../../integrations/pdf'
import { DropdownMenuItem } from '../../ui/components/dropdown-menu'
import { IconButton } from '../../ui/components/icon-button'
import { TreeRow } from '../../ui/components/tree-row'
import { TreeRowList } from '../../ui/components/tree-row-list'
import { pdfDrawingAssetId } from '../import/drawing-copy'
import { scanPdfText } from '../jobs'
import type { PdfDocument } from '../model/document'
import type { PdfSetSession, PdfSetState } from '../project/session'
import { usePdfSearchOptions } from '../app/search-mode'
import { Count, countText } from './count'
import type { FindHit } from '../../ui/find-stepping'
import { foldQuery, type TextHit } from './panel-model'
import { readerPageTexts } from './reader-data'
import { SectionRow } from './section-row'
import { usePdfSidebarSectionOpen } from './sidebar-sections'
import { useFindTarget } from './use-find-target'
import {
  type SetSearchGroup,
  type SetSearchMember,
  type SetSearchRead,
  searchSetMembers,
  setSearchHitCount,
} from './set-search'

/** Waiting time after the last key before the set is searched, ms. */
const SET_SEARCH_DELAY_MS = 300
/** Members whose scanned text is kept for the next query (the last read first out). */
const SCANNED_MEMBERS_KEPT = 24

/** Scanned text of members not open, by document, file and pages (`scannedText`). */
const scanned = new Map<string, Promise<PdfPageText[]>>()

/**
 * The text of a member's pages from its file (`pdf.text-scan`), read once per file and pages. The
 * scan is not cancelled with the query: the next query uses what it read.
 */
function scannedText(session: PdfSetSession, document: PdfDocument): Promise<PdfPageText[]> {
  const indexes = [...new Set(document.pages.map((page) => page.sourceIndex))]
  const key = `${document.documentId}|${pdfDrawingAssetId(document.source)}|${indexes.join(',')}`
  let text = scanned.get(key)
  if (text) {
    scanned.delete(key)
    scanned.set(key, text)
    return text
  }
  text = session.memberBytes(document.documentId).then(async (bytes) => {
    if (!bytes) throw new Error('The member’s file is missing.')
    const output = await scanPdfText(bytes, indexes)
    return output.pages.map((page) => ({ pageIndex: page.pageIndex, runs: page.runs }))
  })
  scanned.set(key, text)
  text.catch(() => {
    if (scanned.get(key) === text) scanned.delete(key)
  })
  for (const old of scanned.keys()) {
    if (scanned.size <= SCANNED_MEMBERS_KEPT) break
    scanned.delete(old)
  }
  return text
}

export interface PdfSetSearchSectionProps {
  session: PdfSetSession
  state: PdfSetState
  /** The left panel's search field. */
  query: string
  /** An open document by id (its live pages), or null. */
  openDocument(documentId: string): PdfDocument | null
  /** The reader of an open document, or null. */
  readerOf(documentId: string): PdfReader | null
  /** Shows a hit of a member. */
  showHit(documentId: string, hit: TextHit): void
}

/** A row of the section: a member's heading or one of its hits (`index` in all hits). */
type Row =
  | { kind: 'member'; group: SetSearchGroup }
  | { kind: 'hit'; group: SetSearchGroup; hit: TextHit; index: number }

export function PdfSetSearchSection({
  session,
  state,
  query,
  openDocument,
  readerOf,
  showHit,
}: PdfSetSearchSectionProps) {
  const [open, setOpen] = usePdfSidebarSectionOpen('setSearch')
  const folded = foldQuery(query)
  const members = useMemo(
    () =>
      state.members.flatMap((view): SetSearchMember[] =>
        view.documentId ? [{ documentId: view.documentId, name: view.name }] : [],
      ),
    [state.members],
  )
  const { matchCase, wholeWord } = usePdfSearchOptions()
  // Match case searches the query as typed: its key too.
  const searched = matchCase ? query.trim() : folded
  const key = `${members.map((member) => member.documentId).join(',')}|${searched}|${matchCase}|${wholeWord}`

  // The text of a member: its reader when open, else its file scanned (kept for the next query).
  const host = useRef({ session, openDocument, readerOf })
  host.current = { session, openDocument, readerOf }
  const read = useRef<SetSearchRead>(async (documentId) => {
    const { session, openDocument, readerOf } = host.current
    const live = openDocument(documentId)
    const reader = live && readerOf(documentId)
    if (live && reader)
      return {
        pages: live.pages,
        texts: await readerPageTexts(
          reader,
          live.pages.map((page) => page.sourceIndex),
        ),
      }
    const document = live ?? (await session.memberDocument(documentId))
    if (!document) return null
    return { pages: document.pages, texts: await scannedText(session, document) }
  })

  const [result, setResult] = useState<{
    key: string
    groups: readonly SetSearchGroup[]
    done: boolean
  }>({ key: '', groups: [], done: true })
  useEffect(() => {
    if (!folded || !members.length) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      const sheets = state.set?.sheets
      void searchSetMembers(members, searched, read.current, {
        signal: controller.signal,
        matchCase,
        wholeWord,
        // The project's current revisions only.
        keepPage: (documentId, pageId) => !isSupersededInRegister(sheets, documentId, pageId),
        onGroups: (groups) => setResult({ key, groups, done: false }),
      }).then(
        (groups) => setResult({ key, groups, done: true }),
        () => {
          /* cancelled by the next query */
        },
      )
    }, SET_SEARCH_DELAY_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [key])

  const current = result.key === key ? result : { groups: [], done: !members.length }
  const total = setSearchHitCount(current.groups)
  const rows = useMemo(() => {
    let index = 0
    return current.groups.flatMap((group): Row[] => [
      { kind: 'member', group },
      ...group.hits.map((hit): Row => ({ kind: 'hit', group, hit, index: index++ })),
    ])
  }, [current.groups])
  const hitRows = useMemo(
    () => rows.filter((row): row is Extract<Row, { kind: 'hit' }> => row.kind === 'hit'),
    [rows],
  )
  // Find next and previous in set reading order, when the tab has no search of its own (no PDF
  // open): the same model as the tab's search, from the first member.
  const findHits = useMemo(
    () =>
      hitRows.map(
        (row): FindHit => ({
          key: `${row.group.documentId}#${row.index}`,
          position: null,
          earlier: false,
        }),
      ),
    [hitRows],
  )
  const find = useFindTarget({
    hits: findHits,
    resetKey: key,
    partial: !current.done,
    includeEarlier: false,
    priority: 0,
    position: () => null,
    show: (index) => {
      const row = hitRows[index]
      if (row) showHit(row.group.documentId, row.hit)
    },
  })
  const active = find.current
  const show = find.showAt
  if (!folded) return null
  return (
    <section aria-label="Project search" data-testid="pdf-set-search" className="contents">
      <SectionRow
        sectionId="setSearch"
        label="Text in project"
        icon={<SidebarIcon id="find" />}
        open={open}
        onToggle={() => setOpen(!open)}
        secondary={
          !current.done ? (
            'Searching…'
          ) : total > 0 ? (
            <Count
              value={active >= 0 ? `${active + 1} / ${total}` : total}
              title={countText(total, 'hit', 'hits')}
            />
          ) : undefined
        }
        menu={
          <>
            <DropdownMenuItem disabled={total === 0} onSelect={() => show(0)}>
              <ChevronUp />
              First hit
            </DropdownMenuItem>
            <DropdownMenuItem disabled={total === 0} onSelect={() => show(total - 1)}>
              <ChevronDown />
              Last hit
            </DropdownMenuItem>
          </>
        }
        trailing={
          <>
            <IconButton
              variant="ghost"
              size="icon-xs"
              label="Previous hit in project"
              disabled={total === 0}
              onClick={() => find.step(-1)}
            >
              <ChevronUp />
            </IconButton>
            <IconButton
              variant="ghost"
              size="icon-xs"
              label="Next hit in project"
              disabled={total === 0}
              onClick={() => find.step(1)}
            >
              <ChevronDown />
            </IconButton>
          </>
        }
      >
        {current.done && rows.length === 0 ? (
          <p className="panel-empty">
            {members.length ? 'No text found in the project' : 'No member of the project is found'}
          </p>
        ) : (
          <TreeRowList
            items={rows}
            getKey={(row) =>
              row.kind === 'member' ? `member:${row.group.documentId}` : `hit:${row.index}`
            }
            renderRow={(row) =>
              row.kind === 'member' ? (
                <TreeRow
                  compact
                  icon={<SidebarIcon id="doc-pdf" />}
                  label={row.group.name}
                  secondary={
                    row.group.failed ? (
                      'Not readable'
                    ) : (
                      <Count
                        value={row.group.hits.length}
                        title={countText(row.group.hits.length, 'hit', 'hits')}
                      />
                    )
                  }
                  ariaLabel={`${row.group.name}: ${
                    row.group.failed
                      ? 'its text could not be read'
                      : countText(row.group.hits.length, 'hit', 'hits')
                  }`}
                />
              ) : (
                // A result the search field's ↑ ↓ reach.
                <div data-search-result="">
                  <TreeRow
                    compact
                    depth={1}
                    icon={<SidebarIcon id="text-hit" />}
                    active={row.index === active}
                    label={row.hit.context}
                    secondary={row.hit.label}
                    ariaLabel={`${row.group.name}, page ${row.hit.label}: ${row.hit.context}`}
                    onRowClick={() => show(row.index)}
                  />
                </div>
              )
            }
          />
        )}
      </SectionRow>
    </section>
  )
}
