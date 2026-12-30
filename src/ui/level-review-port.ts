/**
 * The drawings' levels and grid for Project › Levels and grids. The page may not import `src/pdf`
 * (`design-app-not-pdf`), and it opens in every app, so two things meet here:
 *
 * - **The source:** the router lends a loader of the PDF side's reader
 *   (`src/pdf/level-review-entry.ts`), loaded when the page first opens, never before.
 * - **The review:** plain data (rows, the grid, the status line, merge suggestions, shift notices),
 *   worked out in a worker (LR17). An action is sent there too and answers with a plain patch of the
 *   fields it changes, which the settings dialog's draft replays on the project as it is at OK
 *   (`applyLevelReviewPatch`). A session's `update` hands it the draft: rows read the draft's saved
 *   values.
 *
 * Where nothing is lent (the Shopify embed, a target without the PDF app) `useLevelReview` answers
 * `unavailable` and the page shows what is saved. Nothing here is saved on the project (LR2).
 */
import { useEffect, useRef, useState } from 'react'
import type { LevelReviewPatch } from '../persistence/level-review-patch'
import type { LevelShiftInput } from '../persistence/level-shifts'
import type { ProjectDocument } from '../persistence/project-document'
import type {
  LevelMerge,
  ProjectLevel,
  ProjectLevelElevation,
  ProjectValueStatus,
} from '../persistence/project-levels'
import type { SetDiscipline } from '../persistence/set-disciplines'

/** A box on a page, page mm (`PdfBox`, written out: the page may not import the PDF side). */
export interface LevelReviewBox {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** A reading behind a level's elevation (`LevelEvidence`, LR8), never saved. */
export interface LevelReviewEvidence {
  discipline: SetDiscipline | null
  elevationMm: number
  documentId: string
  pageId: string
  sheetNumber: string | null
  boxMm: LevelReviewBox
  /** The text as the page writes it; empty where an older reading kept none. */
  text: string
  reader: 'level-table' | 'level-tag' | 'slab-tag'
  confidence: 'high' | 'medium' | 'low'
}

/** A plan view under its level (`LevelView`, LR3). */
export interface LevelReviewView {
  /** `documentId|entryId`: the key the actions take. */
  key: string
  documentId: string
  documentName: string
  pageId: string
  sheetNumber: string | null
  number: string | null
  title: string | null
  scale: string | null
  discipline: string | null
  aspect: string | null
  coverage: string | null
  levelId: string | null
  /** Every level it is at, lowest first (a typical floor's range); empty when unplaced. */
  levelIds: string[]
  range: { from: string; to: string } | null
  levelText: string | null
  confirmed: boolean
  /** Why its level is in doubt, or null. */
  doubt: string | null
  slabMm: number | null
  /** Where it is on its page, page mm: what Go to shows (LR9). */
  boxMm: LevelReviewBox | null
  /** A plan, not a key plan or a ceiling plan: it takes an aspect and a coverage. */
  takesTags: boolean
}

/** A choice of a view's aspect or coverage (`value`: the id saved). */
export interface LevelReviewChoice {
  value: string
  label: string
}

/** A level's row (`ListedLevel`): saved, proposed or both. */
export interface LevelReviewRow {
  /** The key the actions take (`levelRowKey`). */
  key: string
  id: string
  name: string
  aliases: string[]
  /** Its place from the lowest (0). */
  order: number
  elevations: ProjectLevelElevation[]
  /** `proposed`: not saved; `saved`: kept with edits, not confirmed; `confirmed`; `rejected`. */
  status: 'proposed' | 'saved' | 'confirmed' | 'rejected'
  /** Whether a saved level stands behind it. */
  saved: boolean
  /** A proposal as it would be saved, as Edited, so an edit has a saved level to change; else null. */
  asRead: ProjectLevel | null
  views: LevelReviewView[]
  /** What is in doubt about it, in words: the Check column. */
  checks: string[]
  mergedFrom: LevelMerge[]
  evidence: LevelReviewEvidence[]
}

/** The project grid in force: the saved one, else the one the plan views agree on (LR6). */
export interface LevelReviewGrid {
  source: 'derived' | 'saved'
  /** The saved grid's status; null for a derived grid. */
  status: ProjectValueStatus | null
  families: {
    angleDeg: number
    lines: {
      name: string
      aliases: readonly string[]
      offsetMm: number
      /** Plan views naming it: of those a derived grid was built from; every one for a saved. */
      views: number
    }[]
    spacings: { from: string; to: string; spacingMm: number }[]
  }[]
  origin: [string, string] | null
  names: string[]
  /** How many plan views a derived grid was built from (0 for a saved one). */
  viewCount: number
  /** Names the views agree on that the grid has no line for, saved or derived. */
  unlisted: string[]
}

/** The index status line (LR7). */
export interface LevelReviewStatus {
  /**
   * `none`: the project has no sheets to read, no line; `not-indexed`: nothing stored on this
   * device; `indexing`: some sheets not fully indexed; `indexed`: every sheet read is.
   */
  state: 'none' | 'not-indexed' | 'indexing' | 'indexed'
  /** Sheets fully indexed. */
  read: number
  /** Sheets of the project. */
  total: number
  /** Sheets read but not fully indexed yet. */
  indexing: number
  /** The line in words; null for `none`. */
  text: string | null
}

/** A suggested merge of two levels (`LevelMergeSuggestion`, LM3). */
export interface LevelReviewSuggestion {
  levels: [string, string]
  /** "P8 and B8 look like the same level". */
  text: string
  detail: string
}

/** A renumbering Check revision links would offer (`levelShiftSuggestions`, LR4). */
export interface LevelReviewShiftNotice {
  key: string
  /** "100CD names each level one higher from L13 up." */
  text: string
  /** The newer issue of the pair it was read on: the dialog opens there. */
  issueId: string
  /** The rule it would be: which levels it covers, for Confirm on rows (LR16). */
  shift: LevelShiftInput
}

export interface LevelReviewRefusal {
  refusal: string
}

/** One action of the page, as plain data: keys are `LevelReviewRow.key` and `LevelReviewView.key`. */
export type LevelReviewAction =
  /** Confirm all (`keys` null) or Confirm on the ticked rows: levels, views' levels, their links. */
  | { kind: 'confirm'; keys: readonly string[] | null }
  | { kind: 'reject'; keys: readonly string[] }
  | { kind: 'restore'; keys: readonly string[] }
  /** Merge into…: `levels` (saved or proposed) into the one that stays. */
  | { kind: 'merge'; into: string; levels: readonly string[] }
  /** A view moved to a level by hand; null: back to the drawing's reading. */
  | { kind: 'place-view'; viewKey: string; levelId: string | null }
  /** A view's level list by hand (PLV8): a typical plan's range corrected for this view. */
  | { kind: 'view-levels'; viewKey: string; levelIds: readonly string[] }
  /** A view's aspect or coverage by hand; null, or the drawing's own reading: back to the reading. */
  | { kind: 'view-aspect' | 'view-coverage'; viewKey: string; value: string | null }
  /** The grid in force saved as confirmed, needing no saved fit (LR6). */
  | { kind: 'confirm-grid' }

/** What the page can do with the rows. */
export interface LevelReviewActions {
  /**
   * The action on the project as shown (the draft), worked out off the page's thread: its plain
   * patch, for the draft to replay on the project as it is at OK (LR10), or its refusal.
   */
  run(action: LevelReviewAction): Promise<LevelReviewPatch | LevelReviewRefusal>
  /** How many of the ticked rows Confirm would change (0: say why it is disabled). */
  rowsToConfirm(keys: readonly string[]): number
  /** The level the newest drawings name among `ids`: Merge into…'s preselection (LM1). */
  newestLevel(ids: readonly string[]): string | null
}

/** One read of the review, for one project as it was then. */
export interface LevelReview {
  projectId: string
  /** Lowest first, as the list orders them; `reviewOrder` is doubtful first, then highest first. */
  levels: LevelReviewRow[]
  /** `levels`' keys in the review's order (`levelsForReview`, LR8). */
  reviewOrder: string[]
  /** Plan views at no level. */
  unplaced: LevelReviewView[]
  /** What a view's Aspect and Coverage offer (LR3): the aspect list in force. */
  viewChoices: { aspects: LevelReviewChoice[]; coverages: LevelReviewChoice[] }
  rejected: LevelReviewRow[]
  grid: LevelReviewGrid | null
  status: LevelReviewStatus
  suggestions: LevelReviewSuggestion[]
  /** Shifts detected between issues and not ruled on yet (LR4); Confirm asks first (LR16). */
  shiftNotices: LevelReviewShiftNotice[]
  actions: LevelReviewActions
}

/** A live review of one project: the listener hears each new one (library or index changed). */
export interface LevelReviewSession {
  /** The project as shown now (the draft); read again, at the cost of what changed. */
  update(project: ProjectDocument): void
  close(): void
}

/** What the PDF side lends the settings page. */
export interface LevelReviewSource {
  open(project: ProjectDocument, listener: (review: LevelReview) => void): LevelReviewSession
}

let loader: (() => Promise<LevelReviewSource>) | null = null
let loaded: Promise<LevelReviewSource> | null = null

/** Lends the source's loader; returns the unregistration. */
export function registerLevelReviewSource(load: () => Promise<LevelReviewSource>): () => void {
  loader = load
  loaded = null
  return () => {
    if (loader !== load) return
    loader = null
    loaded = null
  }
}

/** The source, loaded on first use; null when none is lent. */
export function levelReviewSource(): Promise<LevelReviewSource> | null {
  if (!loader) return null
  const load = loader
  loaded ??= load().catch((error: unknown) => {
    loaded = null
    throw error
  })
  return loaded
}

/** What the page has of the review now. */
export type LevelReviewState =
  | { state: 'unavailable' }
  | { state: 'loading' }
  | { state: 'ready'; review: LevelReview }

/** The review of `project` (the draft shown), live while mounted (see the file comment). */
export function useLevelReview(project: ProjectDocument): LevelReviewState {
  const [state, setState] = useState<LevelReviewState>(() =>
    levelReviewSource() ? { state: 'loading' } : { state: 'unavailable' },
  )
  const latest = useRef(project)
  latest.current = project
  const session = useRef<LevelReviewSession | null>(null)
  const projectId = project.documentId
  useEffect(() => {
    const source = levelReviewSource()
    if (!source) {
      setState({ state: 'unavailable' })
      return
    }
    let live = true
    setState({ state: 'loading' })
    source.then(
      (loadedSource) => {
        if (!live) return
        session.current = loadedSource.open(latest.current, (review) => {
          if (live) setState({ state: 'ready', review })
        })
      },
      () => {
        if (live) setState({ state: 'unavailable' })
      },
    )
    return () => {
      live = false
      session.current?.close()
      session.current = null
    }
  }, [projectId])
  useEffect(() => {
    session.current?.update(project)
  }, [project])
  return state
}
