/**
 * The level results' engine: the level list, grid, fits, level checks and the settings page's
 * review, worked out away from the page's thread by the one worker the Drawing index and the
 * settings page share.
 *
 * - **It reads the stored indexes itself,** through its own connection to the store: register sheets
 *   by `readProjectDocuments`, PDFs through `indexablePdf`'s copies sent by the page. A write costs
 *   its own document's read and one pass over the views, through the caches `LR-6a` keeps per
 *   unchanged document and text. The page says which files were written (`written`), since a worker
 *   hears nothing of another context's store.
 * - **What goes back is plain, and only what changed:** rows are cut into parts of JSON bytes by
 *   document (`partsOf`), each compared with what this session last sent. A written sheet sends its
 *   bucket and the header. Bytes are transferred, so receiving costs nothing and the page parses
 *   a part at a time (`./level-results-client.ts`). `LevelView.view` goes without its `grids`.
 * - **State is sessions by name, each with what the page last sent** (fields of the project, sliced
 *   when long). Nothing here touches a window, so it could serve several windows from a browser
 *   `SharedWorker` later; an ordinary worker per window serves today. A session the engine no longer
 *   holds (the idle worker ended) answers `lost`, and the page sends it all again.
 *
 * The runner is the job runner's, one job at a time, so a session's steps stay in order. Unit tests,
 * and a page whose store cannot be reached from a worker, run this same engine in process.
 */
import type { DrawingIndexStore } from '../../persistence/drawing-index-store'
import { levelReviewPatch, type LevelReviewPatch } from '../../persistence/level-review-patch'
import type { ProjectDocument } from '../../persistence/project-document'
import { currentRevision } from '../../persistence/project-register'
import type { SetFinding } from '../../persistence/set-findings'
import type { LevelReviewAction, LevelReviewRefusal } from '../../ui/level-review-port'
import type { PdfDocument } from '../model/document'
import { projectRegister } from '../store/project-pages'
import { projectStoreIndexing } from '../store/store-index'
import { type DocumentIndex, DocumentIndexReader } from './index-view'
import { levelChecks } from './level-checks'
import type { IndexCheck } from './elements'
import { type LevelList, type LevelListContext, type LevelView, readLevelList } from './level-list'
import { levelReviewChange, levelReviewExtras, type LevelReviewExtras } from './level-review'
import { followedDocuments, followProjectFindings } from './project-findings'
import type { ProjectGrid } from './project-grid'
import {
  projectIndexDocuments,
  projectIndexPagesKey,
  projectIndexSheets,
  readProjectDocuments,
  revisionPageOf,
  sheetsNotIndexed,
} from './project-source'
import { projectGridOfIndexes, readViewFits, type ViewFit } from './view-fits'

export const LEVEL_RESULTS_JOB = 'pdf.level-results'

/** Adjustable policy of the level results. */
export const LEVEL_RESULTS = Object.freeze({
  /** Documents in a part's bucket: a written sheet resends one bucket. */
  bucketDocuments: 50,
  /** Rows in a part at most, so that one part parses well inside a frame. */
  partRows: 400,
  /** A long array field of the project goes in slices of this many, each a task of its own. */
  sliceItems: 1000,
  /** The worker ends after this long idle; its session state goes with it. */
  idleMs: 10 * 60_000,
})

/** `review`: the settings page's, findings followed here. `index`: what the Drawing index shows. */
export type LevelResultsWants = 'review' | 'index'

export type LevelAspects = NonNullable<LevelListContext['aspects']>

/** A value a session holds besides the project's fields. */
export type LevelSessionValue = 'aspects' | 'pdfs' | 'followedPdfs' | 'findings'

export type LevelResultsInput =
  | { op: 'open'; session: string; wants: LevelResultsWants; sheets: boolean }
  /** One project field, or one of the session's values; absent: removed. */
  | {
      op: 'put'
      session: string
      into: 'project' | 'value'
      field: string
      value?: unknown
      /** A slice of a long array: staged until the last one (`start + value.length === total`). */
      slice?: { start: number; total: number }
    }
  | { op: 'compute'; session: string; written: string[] | null }
  | { op: 'action'; session: string; action: LevelReviewAction }
  | { op: 'close'; session: string }

export interface LevelResultPart {
  key: string
  /** JSON of the part; null: as last sent. */
  bytes: Uint8Array | null
}

export type LevelResultsOutput =
  | { lost: true }
  | { done: true }
  | { parts: LevelResultPart[]; files: string[] }
  | { patch: LevelReviewPatch }
  | LevelReviewRefusal

declare module '../../jobs/types' {
  interface JobKinds {
    'pdf.level-results': { input: LevelResultsInput; output: LevelResultsOutput }
  }
}

/** A level as sent: its rows by number, its evidence in parts of its own. */
export type LevelHead = Omit<LevelList['levels'][number], 'views' | 'evidence'> & {
  viewRows: number[]
  evidenceParts?: string[]
}

/** The part `header`. */
export interface LevelResultsHeader {
  levels: LevelHead[]
  rejected: LevelHead[]
  unplaced: number[]
  extras: LevelReviewExtras | null
}

/** A row of a `v:` part: a `LevelView` with its number. */
export type LevelViewRow = LevelView & { row: number }

/**
 * A PDF as the index reads it: the pages and the source, none of its markups. What is sent to the
 * worker for an open or library document.
 */
export function indexablePdf(document: PdfDocument): PdfDocument {
  const { documentId, name, kind, pdfSchemaVersion, revisionId, parentRevisionId, source } =
    document
  return {
    documentId,
    name,
    kind,
    pdfSchemaVersion,
    revisionId,
    parentRevisionId,
    source,
    pages: document.pages.map(({ id, sourceIndex, label, widthMm, heightMm, rotation }) => ({
      id,
      sourceIndex,
      label,
      widthMm,
      heightMm,
      rotation,
      scaleRegions: [],
    })),
  } as unknown as PdfDocument
}

const encoder = new TextEncoder()

interface Session {
  wants: LevelResultsWants
  sheets: boolean
  project: ProjectDocument | null
  values: {
    aspects?: LevelAspects
    pdfs?: PdfDocument[]
    followedPdfs?: PdfDocument[]
    findings?: readonly SetFinding[]
  }
  staged: Map<string, unknown[]>
  /** Bumped by every put: an unchanged read over unchanged inputs computes nothing. */
  inputs: number
  last: { key: string; byDocument: Map<string, DocumentIndex> } | null
  followedRead: Map<string, DocumentIndex>
  /** PDFs as last received by id, with their text: one object per unchanged PDF (the reader's key). */
  pdfs: Map<string, { text: string; document: PdfDocument }>
  /** What the last computation was made of. */
  shown: {
    inputs: number
    read: DocumentIndex[]
    list: DocumentIndex[]
    savedGrid: ProjectDocument['grid']
    grid: ProjectGrid | null
  } | null
  indexing: ReturnType<typeof projectStoreIndexing>
  /** Row numbers by view key, stable for the session. */
  rows: Map<string, number>
  /** What the page holds, by part. */
  sent: Map<string, string>
}

/** The engine over the store `storeOf` gives, made on first use. */
export function createLevelEngine(storeOf: () => DrawingIndexStore) {
  const sessions = new Map<string, Session>()
  // One reader, its documents shared: two sessions on one project read each file once.
  const made = new Map<string, PdfDocument>()
  let reader: DocumentIndexReader | null = null

  const open = (wants: LevelResultsWants, sheets: boolean): Session => {
    const session: Session = {
      wants,
      sheets,
      project: null,
      values: {},
      staged: new Map(),
      inputs: 0,
      last: null,
      followedRead: new Map(),
      pdfs: new Map(),
      shown: null,
      rows: new Map(),
      sent: new Map(),
      indexing: projectStoreIndexing({
        made,
        register: () => projectRegister(session.project as ProjectDocument),
        pageInfo: { pageInfo: () => null },
        resolve(ref) {
          const page = projectRegister(session.project as ProjectDocument).page(ref.pageId)
          if (!page) return null
          return {
            ref: page.ref,
            documentId: page.ref.documentId,
            pageId: page.ref.pageId,
            current: page.current,
            currentPageId: currentRevision(page.sheet).pageId,
          }
        },
      }),
    }
    return session
  }

  const put = (session: Session, input: Extract<LevelResultsInput, { op: 'put' }>) => {
    let value = input.value
    if (input.slice) {
      const held = input.slice.start === 0 ? [] : (session.staged.get(input.field) ?? [])
      for (const item of value as unknown[]) held.push(item)
      if (held.length < input.slice.total) {
        session.staged.set(input.field, held)
        return
      }
      session.staged.delete(input.field)
      value = held
    }
    session.inputs++
    if (input.into === 'value') {
      ;(session.values as Record<string, unknown>)[input.field] = value
      return
    }
    const next = { ...session.project } as Record<string, unknown>
    if (value === undefined) delete next[input.field]
    else next[input.field] = value
    session.project = next as unknown as ProjectDocument
  }

  /** One object per unchanged PDF: the reader keeps its reads by document object. */
  const pdfObject = (session: Session, sent: PdfDocument) => {
    const text = JSON.stringify(sent)
    const held = session.pdfs.get(sent.documentId)
    if (held?.text === text) return held.document
    session.pdfs.set(sent.documentId, { text, document: sent })
    return sent
  }

  const compute = async (session: Session, written: ReadonlySet<string> | null) => {
    const { project, values } = session
    reader ??= new DocumentIndexReader(storeOf())
    const current = reader
    const aspects = values.aspects ?? []

    // Read: costs only what was written.
    const documents =
      session.sheets && project ? projectIndexDocuments(projectIndexSheets(project)) : []
    const key = projectIndexPagesKey(documents)
    const sheetRead = await readProjectDocuments(session.indexing, documents, {
      reader: current,
      last: session.last?.key === key ? session.last.byDocument : null,
      changed: written,
    })
    session.last = { key, byDocument: sheetRead.byDocument }
    const files = new Set(sheetRead.files)
    const list = [...sheetRead.list]
    for (const sent of values.pdfs ?? []) {
      const pdf = pdfObject(session, sent)
      if (pdf.source?.assetId) files.add(pdf.source.assetId)
      list.push(await current.read(pdf))
    }

    // The review's findings naming earlier revisions, followed to the current ones (the Drawing
    // index gives its own, followed on its side).
    let findings = values.findings ?? project?.findings
    const followed =
      session.wants === 'review' && project
        ? followedDocuments(project.findings ?? [], project.sheets)
        : []
    if (followed.length && project) {
      const other = new Map((values.followedPdfs ?? []).map((pdf) => [pdf.documentId, pdf]))
      for (const id of followed) {
        const pageId = revisionPageOf(project.sheets, id)
        const sent = other.get(id)
        const pdf = pageId
          ? session.indexing.indexDocumentOf({ documentId: id, pageId })
          : sent
            ? pdfObject(session, sent)
            : null
        if (!pdf) continue
        const asset = pdf.source?.assetId
        if (asset) files.add(asset)
        if (!session.followedRead.has(id) || !written || (asset && written.has(asset)))
          session.followedRead.set(id, await current.read(pdf))
      }
      findings = followProjectFindings(project.findings ?? [], {
        sheets: project.sheets,
        indexOf: (id) => session.followedRead.get(id) ?? null,
      }).findings
    }

    // Nothing changed (a library write elsewhere): nothing computed again.
    const read = [...list, ...followed.flatMap((id) => session.followedRead.get(id) ?? [])]
    const shown = session.shown
    if (
      shown &&
      shown.inputs === session.inputs &&
      shown.read.length === read.length &&
      shown.read.every((index, i) => index === read[i])
    )
      return { parts: [] as LevelResultPart[], files: [...files] }

    const context: LevelListContext = {
      findings,
      register: project?.sheets,
      members: project?.members,
      aspects,
      levels: project?.levels,
      rejectedLevels: project?.rejectedLevels,
      levelShifts: project?.levelShifts,
    }
    const levels = readLevelList(list, context)
    let extras: LevelReviewExtras | null = null
    let grid: ProjectGrid | null = null
    let fits: ViewFit[] = []
    let checks: IndexCheck[] = []
    if (session.wants === 'review') {
      // The grid reads the documents and the saved grid only: a draft's level edit keeps it.
      const sameDocuments =
        shown?.list.length === list.length && shown.list.every((index, i) => index === list[i])
      grid =
        shown && sameDocuments && shown.savedGrid === project?.grid
          ? shown.grid
          : projectGridOfIndexes(list, project?.grid)
      extras = levelReviewExtras(project as ProjectDocument, list, levels, {
        aspects,
        grid,
        coverage: {
          registerSheets: project ? projectIndexSheets(project).length : 0,
          notIndexed: sheetsNotIndexed(list, documents),
        },
      })
    } else {
      const fitIndex = readViewFits(list, {
        findings,
        grid: project?.grid,
        register: project?.sheets,
      })
      grid = fitIndex.grid
      fits = fitIndex.fits
      checks = levelChecks(
        list,
        { ...context, grid: project?.grid },
        { list: levels, fits: fitIndex },
      )
    }
    session.shown = {
      inputs: session.inputs,
      read,
      list,
      savedGrid: project?.grid,
      grid,
    }
    return {
      parts: changedParts(session, partsOf(session, list, levels, extras, grid, fits, checks)),
      files: [...files],
    }
  }

  const run = async (session: Session, action: LevelReviewAction): Promise<LevelResultsOutput> => {
    const { project, shown, values } = session
    if (!project || !shown) return { refusal: 'Still reading the drawing index.' }
    const next = levelReviewChange(action, shown.list, values.aspects ?? [])(project)
    if ('refusal' in next) return { refusal: next.refusal }
    return { patch: levelReviewPatch(project, next) }
  }

  return {
    async handle(input: LevelResultsInput): Promise<LevelResultsOutput> {
      if (input.op === 'open') {
        sessions.set(input.session, open(input.wants, input.sheets))
        return { done: true }
      }
      if (input.op === 'close') {
        sessions.delete(input.session)
        return { done: true }
      }
      const session = sessions.get(input.session)
      if (!session) return { lost: true }
      if (input.op === 'put') {
        put(session, input)
        return { done: true }
      }
      if (input.op === 'action') return run(session, input.action)
      return compute(session, input.written ? new Set(input.written) : null)
    },
  }
}

function chunked<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let at = 0; at < items.length; at += size) out.push(items.slice(at, at + size))
  return out
}

/** Every part of a result: `[key, value]`, in order; rows in buckets by document. */
function partsOf(
  session: Session,
  documents: readonly DocumentIndex[],
  levels: LevelList,
  extras: LevelReviewExtras | null,
  grid: ProjectGrid | null,
  fits: readonly ViewFit[],
  checks: readonly IndexCheck[],
): [string, unknown][] {
  const bucketOf = new Map<string, number>()
  for (const [at, index] of documents.entries())
    if (!bucketOf.has(index.documentId))
      bucketOf.set(index.documentId, Math.floor(at / LEVEL_RESULTS.bucketDocuments))
  const parts: [string, unknown][] = []
  const inBuckets = <T extends { documentId: string }>(prefix: string, rows: readonly T[]) => {
    const buckets = new Map<number, T[]>()
    for (const row of rows) {
      const bucket = bucketOf.get(row.documentId) ?? -1
      const held = buckets.get(bucket)
      if (held) held.push(row)
      else buckets.set(bucket, [row])
    }
    for (const [bucket, held] of [...buckets].sort(([a], [b]) => a - b))
      for (const [n, slice] of chunked(held, LEVEL_RESULTS.partRows).entries())
        parts.push([`${prefix}:${bucket}.${n}`, slice])
  }

  const seen = new Map<string, LevelViewRow>()
  const numbered = (view: LevelView) => {
    let row = session.rows.get(view.key)
    if (row === undefined) {
      row = session.rows.size
      session.rows.set(view.key, row)
    }
    if (!seen.has(view.key))
      seen.set(view.key, { ...view, view: { ...view.view, grids: null }, row })
    return row
  }
  const head = (level: LevelList['levels'][number]): LevelHead => {
    const { views, evidence, ...rest } = level
    const viewRows = views.map(numbered)
    if (!evidence) return { ...rest, viewRows }
    const evidenceParts = chunked(evidence, LEVEL_RESULTS.partRows).map((slice, n) => {
      const key = `e:${level.id}:${n}`
      parts.push([key, slice])
      return key
    })
    return { ...rest, viewRows, evidenceParts }
  }
  const header: LevelResultsHeader = {
    levels: levels.levels.map(head),
    rejected: levels.rejected.map(head),
    unplaced: levels.unplaced.map(numbered),
    extras,
  }
  parts.push(['header', header])
  if (session.wants === 'index') parts.push(['grid', grid])
  inBuckets('v', [...seen.values()])
  inBuckets('f', fits)
  for (const [n, slice] of chunked(checks, LEVEL_RESULTS.partRows).entries())
    parts.push([`c:${n}`, slice])
  return parts
}

/** The parts with bytes where the page's copy differs; what the page must keep goes as null. */
function changedParts(session: Session, parts: readonly [string, unknown][]): LevelResultPart[] {
  const sent = new Map<string, string>()
  const out: LevelResultPart[] = []
  let different = parts.length !== session.sent.size
  for (const [key, value] of parts) {
    const text = JSON.stringify(value)
    sent.set(key, text)
    const same = session.sent.get(key) === text
    if (!same) different = true
    out.push({ key, bytes: same ? null : encoder.encode(text) })
  }
  session.sent = sent
  return different ? out : []
}
