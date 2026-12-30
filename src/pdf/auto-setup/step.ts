/**
 * The contract of one Auto-setup step: a step reads the document and its stored drawing index (and,
 * when it needs more, loads it first in `load`), gives one row per suggestion, and builds the
 * mutation that writes the rows the user ticked. Steps are pure and never touch the user interface:
 * they also run in the agent tools and headless (`scripts/headless-imports.mjs`), so a step names
 * its Review… (`review`) instead of rendering one.
 *
 * Steps are listed in `./steps/index.ts`; `./model.ts` combines them.
 */
import type { SheetRegister } from '../project/sheet-file-source'
import type { PdfSourceViewport } from '../../integrations/pdf/viewports'
import type { LibraryStore } from '../../platform/platform'
import type { HistoryMutation } from '../../shell/history/document-history'
import type { DocumentIndex } from '../drawing-index/index-view'
import type { IndexPass } from '../drawing-index/passes'
import type { IndexJobState } from '../drawing-index/service'
import type { PdfAutoSetupStepKind } from '../model/auto-setup-mark'
import type { PdfDocument } from '../model/document'
import type { SheetStore, SheetStoreCapabilities } from '../store/types'

export type { PdfAutoSetupStepKind as AutoSetupStepKind } from '../model/auto-setup-mark'

/**
 * What a row offers (AS9, AS10):
 * - `add`: nothing there yet; ticked.
 * - `replace`: a different value set by hand (or by the file); unticked.
 * - `update`: made by Auto-setup before (`autoSetup` mark) and the index now reads otherwise;
 *   ticked.
 * - `choose`: several candidates; unticked until one is picked.
 * - `skipped`: nothing to write, with the reason in `note`; never ticked.
 */
export const AUTO_SETUP_ROW_KINDS = ['add', 'replace', 'update', 'choose', 'skipped'] as const
export type AutoSetupRowKind = (typeof AUTO_SETUP_ROW_KINDS)[number]

/** A candidate of a `choose` row (a link target, a label). */
export interface AutoSetupChoice {
  id: string
  text: string
}

/** A row as a step gives it; `./model.ts` adds its id, step and tick. */
export interface AutoSetupRowDraft<P = unknown> {
  /**
   * Unique within the step and stable across reads of the index (a page id, a page id and a view's
   * detail number): the row's id is `${step}:${key}`, and the `autoSetup` mark of what the row
   * writes saves it, so a later run finds its result.
   */
  key: string
  kind: AutoSetupRowKind
  /** The page the row is about, or null (a document-wide row). */
  pageId: string | null
  /** What is there now, as the user reads it ("1/4″ = 1′-0″"); null: nothing. */
  current: string | null
  /** What Auto-setup would write, as the user reads it; null for a skipped row. */
  suggestion: string | null
  /** "Clipped by view 3", "No scale found" (the reason of a skipped row). */
  note?: string
  /**
   * Ticked by default; absent: by its kind (add and update ticked, the rest not). A skipped row and
   * a choose row without a choice are never ticked (a low-confidence add can start unticked).
   */
  ticked?: boolean
  /** A choose row's candidates. */
  choices?: readonly AutoSetupChoice[]
  /** The step's own data for its mutation; never shown and never sent to the agent. */
  payload: P
}

/** A row of a computed Auto-setup. */
export interface AutoSetupRow<P = unknown> extends AutoSetupRowDraft<P> {
  /** `${step}:${key}`: what the popover, the review and `apply_auto_setup { rows }` name. */
  id: string
  step: PdfAutoSetupStepKind
  ticked: boolean
}

/** A row as its step's mutation gets it: ticked, with the candidate picked for a choose row. */
export type AutoSetupChosenRow<P = unknown> = AutoSetupRow<P> & { choice?: string }

/** What the steps read beyond the index, lent by the app or the agent host; any part may be absent. */
export interface AutoSetupEnvironment {
  /** The library (sets, other PDFs: links across the set, AS8); absent: the PDF alone. */
  library?: Pick<LibraryStore, 'projectsContaining' | 'readProject'>
  /** A PDF of the library, live when open; null when it cannot be read. */
  document?(documentId: string): Promise<PdfDocument | null>
  /**
   * The `/VP` viewports of a PDF of the library by its pages' `sourceIndex` (only `pageIds`' when
   * given; each page's from its own file); [] when unread.
   */
  viewports?(
    documentId: string,
    pageIds?: readonly string[],
  ): Promise<readonly (readonly PdfSourceViewport[])[]>
  /** The drawing index's runs (links across the set, AS8); absent: no run is asked for. */
  index?: AutoSetupIndexRuns
  /**
   * The register a document belongs to (`PdfSheetFileSource.registerOfDocument`): links then name
   * register sheets. Absent: the register of the set the shell chooses.
   */
  register?(documentId: string): Promise<SheetRegister | null>
  /**
   * The sheet store of a document: the index is read through it (`indexOf`, the page's own file),
   * its capabilities choose the steps (SG3) and a project's sheet files are read through its
   * `indexDocumentOf`. Absent or null: the document's own file (`DocumentIndexReader.read`).
   */
  sheets?(documentId: string): SheetStore | null
}

/** The drawing index's runs as the steps ask for them. */
export interface AutoSetupIndexRuns {
  /**
   * Asks for a background run of `passes` on `documentId` (only a drawing set is indexed, as on
   * open), once per `key` for the app session.
   */
  request(documentId: string, passes: readonly IndexPass[], key: string): void
  /** The state of the newest run of `documentId`, or null when none ran this session. */
  state(documentId: string): IndexJobState | null
  /** Calls `listener` when a run starts, moves or ends; returns the unsubscribe. */
  subscribe(listener: () => void): () => void
}

/** What a step's `load` reads from. */
export interface AutoSetupLoadInput {
  document: PdfDocument
  index: DocumentIndex
  environment: AutoSetupEnvironment
  signal?: AbortSignal
}

/** What a step's `rows` and `mutation` read: the document, its index and what `load` returned. */
export interface AutoSetupStepInput<D = unknown> {
  document: PdfDocument
  index: DocumentIndex
  /** `load`'s result; undefined for a step without `load`. */
  data: D
  /**
   * What another step's `load` returned (scale regions read the page scales' `/VP` data); absent:
   * nothing of the others.
   */
  dataOf?(kind: PdfAutoSetupStepKind): unknown
}

/**
 * Where a step's Review… goes (AS5, AS12): the generic review table of its rows (`table`, the
 * default), or an existing dialog of the PDF app opened with the step's rows (Detect scales, Batch
 * Link, Page labels). The app maps these to its dialogs (`AutoSetupReviewHost`).
 */
export type AutoSetupReviewKind = 'table' | 'detect-scales' | 'batch-link' | 'page-labels'

/** One Auto-setup step (see the file comment). `D`: what `load` returns; `P`: its rows' payload. */
export interface AutoSetupStepDefinition<D = unknown, P = unknown> {
  kind: PdfAutoSetupStepKind
  /** The popover's row name: "Page scales". */
  name: string
  /** What `count` applied rows are in the toast: "112 scales", "1 region". */
  summary(count: number): string
  /** Reads what the rows need beyond the index (the set's sheet keys, `/VP`); absent: nothing. */
  load?(input: AutoSetupLoadInput): Promise<D>
  /**
   * The rows from the current pages of the index; pages still indexing give none. Pure: called
   * again whenever the index or the document changes.
   */
  rows(input: AutoSetupStepInput<D>): readonly AutoSetupRowDraft<P>[]
  /**
   * Writes `rows` (at least one; each ticked, choose rows with their `choice`), marking what it
   * writes with `autoSetupMark(kind, row.key)`. Runs inside Apply's one mutation, after the steps
   * before it in the registry; refuses by throwing, as every PDF command (`refuse`).
   */
  mutation(
    rows: readonly AutoSetupChosenRow<P>[],
    input: AutoSetupStepInput<D>,
  ): HistoryMutation<PdfDocument>
  /** Where Review… goes; absent: the generic table. */
  review?: AutoSetupReviewKind
  /**
   * What the step writes beyond the records: `pages` (page labels) or `outline` (bookmarks). A
   * store whose capabilities refuse it leaves the step out (`autoSetupStepsFor`), so its refusal
   * never takes a whole Apply down. Absent: records only.
   */
  writes?: readonly AutoSetupWrite[]
  /**
   * The step whose writes this one's rows read (scale regions: the page scales). When that step is
   * skipped at Apply, this one is skipped too. Absent: none.
   */
  dependsOn?: PdfAutoSetupStepKind
}

/** What a step writes beyond the records (`AutoSetupStepDefinition.writes`). */
export type AutoSetupWrite = 'pages' | 'outline'

/** Whether a store with `capabilities` takes `write` (pages: every page edit; outline). */
export function autoSetupWriteAllowed(
  write: AutoSetupWrite,
  capabilities: SheetStoreCapabilities,
): boolean {
  if (write === 'outline') return capabilities.outline
  return capabilities.insertPages && capabilities.deletePages && capabilities.reorderPages
}

/**
 * The steps a store with `capabilities` can apply: those whose `writes` it takes. Absent
 * capabilities: every step (a PDF on its own, the agent's tests).
 */
export const autoSetupStepsFor = <S extends Pick<AnyAutoSetupStep, 'writes'>>(
  steps: readonly S[],
  capabilities?: SheetStoreCapabilities | null,
): readonly S[] =>
  capabilities
    ? steps.filter((step) =>
        (step.writes ?? []).every((write) => autoSetupWriteAllowed(write, capabilities)),
      )
    : steps

/** A step of any data and payload, as the registry lists them. */
// biome-ignore lint/suspicious/noExplicitAny: the registry holds steps of every data and payload type.
export type AnyAutoSetupStep = AutoSetupStepDefinition<any, any>

/** `step` as written, typed for the registry. */
export const defineAutoSetupStep = <D, P>(
  step: AutoSetupStepDefinition<D, P>,
): AutoSetupStepDefinition<D, P> => Object.freeze(step)
