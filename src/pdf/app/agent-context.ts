/**
 * The PDF app's part of the Agent panel's context (in-app agent plan): the open PDF, the current
 * sheet and page, the selected markups with one line each, the takeoff phase, the "@" candidates
 * (sheets, conditions, markups), the 📷 picture of the current page (the drawing `render_page`
 * makes) and "Show me" on markups and pages.
 */
import { drawnPageContent } from '../agent/page-content'
import { useCallback, useRef } from 'react'
import { AGENT_LIMITS } from '../../config/agent-policy'
import { DRAWING_PHASE_LABELS } from '../../guides/phase'
import type { PdfReader } from '../../integrations/pdf/reader'
import type { PageContent, SheetStore } from '../store/types'
import {
  type AgentAppContext,
  type AgentContextItem,
  type AgentMention,
  type AgentPageRef,
  matchesMention,
  useAgentAppContext,
} from '../../shell/agent/context'
import type { AgentCanvasTarget } from '../../shell/agent/types'
import { renderPagePicture } from '../agent/page-render'
import type { PdfDocument } from '../model/document'
import { markupText, type PdfMarkup } from '../model/markup'
import { isTakeoffKind } from '../model/takeoff'
import { isMeasurementMarkup, measureValue } from '../measure/scale'

/** At most this many of each kind among the "@" candidates. */
const MENTIONS_PER_KIND = 10

/** "S-201 p.3", or "p.3" when the label is the page's number. */
export function pdfPageLabel(document: PdfDocument, pageId: string): string | null {
  const index = document.pages.findIndex((page) => page.id === pageId)
  if (index < 0) return null
  const label = document.pages[index]!.label.trim()
  const number = String(index + 1)
  return !label || label === number ? `p.${number}` : `${label} p.${number}`
}

/** One line for a markup: its kind, its condition, its value or text, its page. */
export function pdfMarkupLine(document: PdfDocument, markup: PdfMarkup): string {
  const parts: string[] = [markup.subject || markup.kind]
  if (isMeasurementMarkup(markup)) {
    const condition = document.records.measurementTypes.find((type) => type.id === markup.typeId)
    if (condition && condition.name !== parts[0]) parts.push(condition.name)
    try {
      const value = measureValue(document, markup).text.label
      if (value) parts.push(value)
    } catch {
      /* an unscaled page has no value */
    }
  } else {
    const text = markupText(markup)
    if (text) parts.push(`"${text.slice(0, 60)}"`)
  }
  const page = pdfPageLabel(document, markup.pageId)
  if (page) parts.push(page)
  return parts.join(' · ')
}

/**
 * Where the takeoff is (IA10's takeoff phase), read from the document: Setup while it has no
 * conditions, Takeoff once it has; with the drawing phase (TG3) when one is set.
 */
export function pdfTakeoffPhase(document: PdfDocument): string {
  const conditions = document.records.measurementTypes.filter((type) => isTakeoffKind(type.kind))
  const phase = conditions.length ? 'Takeoff' : 'Setup (no conditions yet)'
  return document.phase ? `${phase} · ${DRAWING_PHASE_LABELS[document.phase]}` : phase
}

export function pdfMentions(document: PdfDocument, query: string): AgentMention[] {
  const sheets = document.pages
    .map((page, index): AgentMention => {
      const label = pdfPageLabel(document, page.id) ?? `p.${index + 1}`
      return { kind: 'sheet', id: page.id, label, detail: 'Sheet' }
    })
    .filter((mention) => matchesMention(mention.label, query))
    .slice(0, MENTIONS_PER_KIND)
  const conditions = document.records.measurementTypes
    .filter((type) => isTakeoffKind(type.kind) && matchesMention(type.name, query))
    .slice(0, MENTIONS_PER_KIND)
    .map(
      (type): AgentMention => ({
        kind: 'condition',
        id: type.id,
        label: type.name,
        detail: 'Condition',
      }),
    )
  const markups = query
    ? document.records.markups
        .map((markup) => ({ markup, line: pdfMarkupLine(document, markup) }))
        .filter(({ line }) => matchesMention(line, query))
        .slice(0, MENTIONS_PER_KIND)
        .map(
          ({ markup, line }): AgentMention => ({
            kind: 'markup',
            id: markup.id,
            label: line,
            detail: 'Markup',
          }),
        )
    : []
  return [...sheets, ...conditions, ...markups]
}

export interface PdfAgentContextInput {
  /** The PDF shown (its library id), null while none is or the app is hidden. */
  documentId: string | null
  document: PdfDocument | null
  pageId: string | null
  selectedIds: readonly string[]
  reader: () => Promise<PdfReader | null> | PdfReader | null
  /** A page's content from the store when it opens files per page (a project's sheet files). */
  content?: (pageId: string) => Promise<PageContent | null>
  author: () => string
  /** Selects markups and shows the first (`showTakeoffObjects`). */
  showMarkups: (document: PdfDocument, ids: readonly string[]) => void
  goToPage: (pageId: string) => void
  // ── SG-15: a project's Sheets tab ──
  /** The view's store: each page's register sheet and real document (`refOf`). */
  store?: Pick<SheetStore, 'refOf'> | null
  /** The project whose own view the document is (`SheetStores.projectIdOf`), or null. */
  projectId?: string | null
}

/**
 * The register sheet and real document of `pageId` where they are not the view itself (a
 * project's Sheets tab: `sheetId` and the sheet file `sf-…`); none for a single PDF's page.
 */
export function pdfAgentPageRef(
  document: PdfDocument,
  store: Pick<SheetStore, 'refOf'> | null | undefined,
  pageId: string,
): AgentPageRef | null {
  const ref = store?.refOf(pageId)
  if (!ref || (!ref.sheetId && ref.documentId === document.documentId)) return null
  return {
    ...(ref.sheetId && { sheetId: ref.sheetId }),
    documentId: ref.documentId,
    pageId: ref.pageId,
  }
}

/**
 * Whether the view draws from library document `libraryId`: the view itself, or a page's real
 * document (a Sheets tab's sheet files, current and earlier revisions it holds).
 */
export function pdfAgentHolds(
  document: PdfDocument,
  store: Pick<SheetStore, 'refOf'> | null | undefined,
  libraryId: string,
): boolean {
  if (libraryId === document.documentId) return true
  if (!store) return false
  const pages = [...document.pages, ...(document.pageVersions ?? [])]
  return pages.some((page) => store.refOf(page.id)?.documentId === libraryId)
}

/** Registers the PDF app's context while a PDF is shown (built only when the agent reads it). */
export function usePdfAgentContext(input: PdfAgentContextInput): void {
  const latest = useRef(input)
  latest.current = input
  const { documentId, document, pageId, selectedIds, store, projectId } = input
  const shown = !!documentId && !!document && document.documentId === documentId
  const read = useCallback((): Omit<AgentAppContext, 'documentId'> => {
    // Read only while registered, that is while `shown`.
    const pdf = document!
    const byId = new Map(pdf.records.markups.map((markup) => [markup.id, markup]))
    const selection: AgentContextItem[] = []
    for (const id of selectedIds) {
      const markup = byId.get(id)
      if (markup) selection.push({ id, kind: markup.kind, line: pdfMarkupLine(pdf, markup) })
    }
    const page = pageId ? pdfPageLabel(pdf, pageId) : null
    const ref = pageId ? pdfAgentPageRef(pdf, store, pageId) : null
    return {
      app: 'pdf',
      ...(page && pageId && { page: { id: pageId, label: page, ...(ref && { ref }) } }),
      // A Sheets tab's chips name its project and "Show me" finds its sheet files.
      ...(projectId && { projectId }),
      holds: (libraryId: string) => {
        const now = latest.current
        return !!now.document && pdfAgentHolds(now.document, now.store, libraryId)
      },
      selection,
      noun: { one: 'markup', many: 'markups' },
      takeoffPhase: pdfTakeoffPhase(pdf),
      mentions: (query) => pdfMentions(pdf, query),
      picture: async () => {
        const now = latest.current
        if (!now.document || !now.pageId) return null
        const content =
          (await now.content?.(now.pageId)) ??
          (await (async () => {
            const reader = await now.reader()
            return reader ? drawnPageContent(now.document, now.pageId!, async () => reader) : null
          })())
        if (!content) return null
        const picture = await renderPagePicture({
          document: now.document,
          pageId: now.pageId,
          content,
          request: { width: AGENT_LIMITS.defaultRenderWidthPx },
          author: now.author(),
        })
        return {
          blob: new Blob([picture.png as BlobPart], { type: 'image/png' }),
          width: picture.width,
          height: picture.height,
        }
      },
      show: (target: AgentCanvasTarget) => {
        const now = latest.current
        if (!now.document) return false
        const markups = new Set(now.document.records.markups.map((markup) => markup.id))
        const ids = target.ids.filter((id) => markups.has(id))
        if (ids.length) {
          now.showMarkups(now.document, ids)
          return true
        }
        const page =
          target.pageId ?? target.ids.find((id) => now.document!.pages.some((p) => p.id === id))
        if (page && now.document.pages.some((entry) => entry.id === page)) {
          now.goToPage(page)
          return true
        }
        return false
      },
    }
  }, [document, pageId, selectedIds, store, projectId])
  useAgentAppContext(shown ? documentId : null, read)
}
