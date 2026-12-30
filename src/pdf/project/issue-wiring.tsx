/**
 * The PDF app's side of issues and the drawing register: Bring in issue…, Drawing register… and the
 * What changed tab (`impactPanel`, follower kind `issue-impact`), kept out of `pdf-app.tsx`, which
 * mounts what this returns. The app's Carry forward and board Update are lent to the agent
 * (`issue-runner.ts`); estimate rows take their $ effect from the Estimator's link (`lineEffects`).
 *
 * Bringing in an issue: the dialog offers the issue's files, uploaded or existing PDFs of the
 * project or library (`issueFileChoices`, the ones recognised as the issue preselected,
 * `preselectedIssueFiles`), one PDF or several (one issue). **Issues always produce sheet files**
 * (project sheets limits): the files go to project intake with the issue's name, date and phase
 * (`runProjectIntake`), which splits them into sheet files and records their revisions with the
 * issue; What changed opens on it once intake is done. The register is no longer filled from member
 * PDFs (`fillRegister`), and no PDF becomes a member with register sheets (`applyIssue`, the first
 * issue before `SG-21`).
 */
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { lendIntakeIssueRemover, lendIntakeLinkCheck } from '../../platform/project-intake'
import { drawingIndexStore } from '../drawing-index/cache'
import { commitRevisionLinks } from '../revisions/links/commit-links'
import { revisionLinkProblemsOfIssue } from '../revisions/links/dialog-model'
import {
  RevisionLinksDialog,
  type RevisionLinksTarget,
} from '../revisions/links/revision-links-dialog'
import { revisionAlignmentDeps } from '../revisions/runner'
import { toast } from '../../ui/components/sonner'
import { type ImpactAction, registerAssetIds } from '../../persistence/project-register'
import { filesWithNoIndex } from '../intake/after-work'
import type { ProjectDocument } from '../../persistence/project-document'
import type { FileHost, LibraryStore } from '../../platform/platform'
import type { DocumentIndex } from '../drawing-index/index-view'
import { aspectListFor, drawingTagsStore } from '../settings/drawing-tags'
import type { PdfLinkPlace } from '../links/use-pdf-links'
import type { PdfDocument } from '../model/document'
import { PDF_EXTENSION, PDF_MIME, type PdfSession } from '../session/pdf-session'
import { type BoardLibrary } from '../board/board-store'
import { estimateLinkSource } from '../../shell/estimate-link'
import { openProjectSheets } from '../../shell/project-sheets-route'
import { isSheetFileDocumentId } from '../../persistence/sheet-file-ref'
import {
  type IntakePdf,
  projectSheetsIntake,
  runProjectIntake,
} from '../../ui/project-intake/intake-ui'
import { type HeadlessProjectStoreDeps, headlessProjectStore, openProjectStore } from './auto-links'
import type { ProjectSheetStore, RegisterStepResult } from '../store/project-store'
import type { ProjectRegisterState } from '../store/project-history'
import { commitIssueEdit, commitIssueMove, ISSUE_EDIT_REFUSALS } from './issue-edit'
import type { IssueActions } from './issue-edit-dialogs'
import { commitIssueDelete } from './issue-delete'
import {
  applyStoreIssueSetup,
  type IssueProjectStore,
  issueImpactIndexes,
  storeIssueSetup,
} from './issue-store'
import {
  openRegisterRevision,
  registerFileNameOf,
  sheetFileRevisionNames,
} from './register-revision'
import { updateBoardClipToRevision } from './board-update'
import { autoSetupAppliedText } from '../auto-setup/model'
import type { AutoSetupEnvironment } from '../auto-setup/step'
import type { IssueSetupGroup } from './issue-setup'
import { carryAcrossFilesMutation, findCarriedCopy } from './carry-forward'
import { lendProjectIssueRunner } from './issue-runner'
import {
  BringInIssueDialog,
  type BringInIssueInput,
  DrawingRegisterDialog,
  WhatChangedPanel,
} from './issue-dialogs'
import type { LibraryFolder } from '../../persistence/library-entry'
import {
  type IssueFileChoices,
  issueFileChoices,
  issueSheetNumbersOf,
  preselectedIssueFiles,
} from '../volume-split/issue-choice'
import { issueNarrative } from './issue-narrative'
import {
  type ImpactBoard,
  type ImpactEstimate,
  type ImpactProjectRecords,
  type ImpactRow,
  issueImpactRows,
  issueOf,
  resolveImpactRows,
  withEstimateEffects,
} from './issue-impact'
import { type IssuePair, editRegisterSheet, transmittalCsv, transmittalRows } from './register'
import type { PdfSetSession } from './session'

export interface PdfProjectIssuesOptions {
  session: PdfSession | null
  setSession: PdfSetSession
  library: Pick<
    LibraryStore,
    'listLibrary' | 'listFolders' | 'readEstimatorDocument' | 'readBoard' | 'readProject'
  >
  files: Pick<FileHost, 'pickFiles' | 'saveFile'>
  showPlace(place: PdfLinkPlace): void
  openEstimate?: (estimateId: string) => void
  openBoard?: (boardId: string) => void
  openDesign?: (designId: string) => void
  /** The markup author's name: who resolved a row. */
  author(): Promise<string>
  /** Opens the What changed tab (follower kind `issue-impact`), a PDF tab first when none. */
  openImpactTab(documentId: string | null): void
  /** Shows a PDF's markups selected (its tab opened first). */
  showMarkups(documentId: string, markupIds: readonly string[]): void
  /** The board library, for Update on a clip (the board's own Update). */
  boards: BoardLibrary
  /** What Auto-setup's steps read beyond the index (the Setup section of What changed). */
  autoSetupEnvironment?: () => AutoSetupEnvironment
  /**
   * The project's records (its store's query) for a sheet-file issue's takeoff hint; absent or
   * null: none read (the project's sheets tab is not open).
   */
  projectRecords?(projectId: string): ImpactProjectRecords | null
  /**
   * The platform's project sheet storage and the project editor: Setup and What changed of a
   * sheet-file project read through a store made over them while its Sheets tab is closed
   * (`headlessProjectStore`); the open tab's store otherwise. Absent or null: only an open tab's.
   */
  projectSheets?: HeadlessProjectStoreDeps | null
}

/** The store of `project`'s sheets: its open tab's, else one over the storage. */
function issueProjectStore(
  options: Pick<PdfProjectIssuesOptions, 'projectSheets'>,
  project: ProjectDocument,
): IssueProjectStore | null {
  const open = openProjectStore(project.documentId)
  if (open) return { store: open, open: true }
  return options.projectSheets
    ? { store: headlessProjectStore(project, options.projectSheets), open: false }
    : null
}

/** The project's sheets (through its store), estimates and boards an issue's impact reads. */
async function impactSources(
  options: PdfProjectIssuesOptions,
  project: ProjectDocument,
  issueId?: string,
): Promise<{
  documents: Map<string, PdfDocument>
  /** The PDFs' drawing indexes, for the Levels and grids rows. */
  indexes: DocumentIndex[]
  estimates: ImpactEstimate[]
  boards: ImpactBoard[]
  names: Map<string, string>
}> {
  const documents = new Map<string, PdfDocument>()
  const indexes: DocumentIndex[] = []
  const estimates: ImpactEstimate[] = []
  const boards: ImpactBoard[] = []
  const names = new Map(
    (await options.library.listLibrary().catch(() => [])).map((entry) => [entry.id, entry.name]),
  )
  for (const member of project.members) {
    // Member PDFs are no project target: the sheets are read through the store below.
    const kind = member.kind ?? 'pdf'
    if (kind === 'estimate') {
      const read = await options.library
        .readEstimatorDocument('estimate', member.documentId)
        .catch(() => null)
      if (read && Array.isArray(read.lines))
        estimates.push({
          documentId: member.documentId,
          name: names.get(member.documentId) ?? member.fileName,
          lines: read.lines as ImpactEstimate['lines'],
        })
    } else if (kind === 'board') {
      const read = await options.library.readBoard(member.documentId).catch(() => null)
      if (read)
        boards.push({
          documentId: member.documentId,
          name: read.name,
          items: read.items as ImpactBoard['items'],
        })
    }
  }
  // A sheet-file issue's revisions, each from its own file through the project's store.
  const held = issueId ? issueProjectStore(options, project) : null
  if (held && issueId)
    indexes.push(...(await issueImpactIndexes(held.store, project, issueId).catch(() => [])))
  return { documents, indexes, estimates, boards, names }
}

/** Opens a document in the session (in the background), resolving to it, or null. */
async function openInSession(session: PdfSession, documentId: string): Promise<PdfDocument | null> {
  const open = session.get(documentId)?.document
  if (open) return open
  const opened = await session.open(documentId, { background: true }).catch(() => null)
  return opened?.status === 'opened' ? (session.get(documentId)?.document ?? null) : null
}

/** Carry forward of `markupIds` from the older revision onto the newer one; the refusal, or null. */
async function carryMarkups(
  session: PdfSession,
  pair: IssuePair,
  markupIds: readonly string[],
): Promise<string | null> {
  const older = await openInSession(session, pair.older.documentId)
  const newer = await openInSession(session, pair.newer.documentId)
  if (!older || !newer) return 'A revision of the sheet could not be opened.'
  const mutation = carryAcrossFilesMutation(older, pair.older.pageId, pair.newer.pageId, {
    markupIds,
  })
  if (!mutation) return 'There is nothing to carry forward.'
  const result = session.run(pair.newer.documentId, mutation)
  return result.status === 'committed' ? null : 'The markup could not be carried forward.'
}

/** How long Edit…, Move… and Delete… wait for the project's sheets tab to open its store. */
const PROJECT_STORE_WAIT_MS = 10_000

/** `find()` once it answers, polled every 100 ms for at most `ms`; null after that. */
async function waitFor<T>(find: () => T | null, ms: number): Promise<T | null> {
  const until = Date.now() + ms
  for (;;) {
    const found = find()
    if (found || Date.now() >= until) return found
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

/** `project` with the register its open sheets store holds (unsaved register steps included). */
function projectWithStoreRegister(
  project: ProjectDocument,
  register: ProjectRegisterState,
): ProjectDocument {
  if (project.sheets === register.sheets && project.issues === register.issues) return project
  return {
    ...project,
    sheets: register.sheets.length ? [...register.sheets] : undefined,
    issues: register.issues.length ? [...register.issues] : undefined,
  } as ProjectDocument
}

export function usePdfProjectIssues(options: PdfProjectIssuesOptions): {
  dialogs: ReactNode
  /** The What changed tab's content. */
  impactPanel: ReactNode
  bringIn(): void
  openRegister(): void
  /** Check revision links…. */
  checkRevisionLinks(target?: RevisionLinksTarget): void
  /** The same, asked from outside (LR4): waits until `projectId` is the project here. */
  checkRevisionLinksOf(projectId: string, target: RevisionLinksTarget): void
  whatChanged(issueId: string): void
} {
  const latest = useRef(options)
  latest.current = options
  const { setSession } = options
  const [bringing, setBringing] = useState<{
    choices: IssueFileChoices
    folders: readonly LibraryFolder[]
    preselected: string[]
  } | null>(null)
  const [register, setRegister] = useState(false)
  // The intake panel's Remove added sheets…: the register opened on that issue's Delete.
  const [deleteFirst, setDeleteFirst] = useState<string | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const [rows, setRows] = useState<ImpactRow[] | null>(null)
  const [setupGroups, setSetupGroups] = useState<IssueSetupGroup[] | null>(null)
  const [names, setNames] = useState<Map<string, string>>(new Map())
  const [tick, setTick] = useState(0)
  const project = setSession.getState().set
  const openRevisionLinksRef = useRef<(target: RevisionLinksTarget) => Promise<void>>(
    async () => {},
  )
  // Lends this project's Remove added sheets… to the intake panel.
  const projectId = project?.documentId ?? null
  useEffect(
    () =>
      projectId
        ? lendIntakeIssueRemover(projectId, (issueId) => {
            setDeleteFirst(issueId)
            setRegister(true)
          })
        : undefined,
    [projectId],
  )
  // Lends this project's "Check 3 sheets…" (RL7), a new one with every revision of the project: the
  // panel counts again. With the Sheets tab closed the index is not read (nothing is opened for it).
  const projectRevision = project?.revisionId ?? null
  // The project's revision is what renews the check.
  useEffect(
    () =>
      projectId
        ? lendIntakeLinkCheck(projectId, {
            problems: async (issueId, signal) => {
              const current = setSession.getState().set
              if (current?.documentId !== projectId) return 0
              const open = openProjectStore(projectId)
              return revisionLinkProblemsOfIssue(
                current,
                issueId,
                open ?? { indexDocumentOf: () => null },
                open ? drawingIndexStore() : null,
                signal,
              )
            },
            open: (issueId) => void openRevisionLinksRef.current({ issueId }),
          })
        : undefined,
    [projectId, projectRevision],
  )
  // The issue shown: the one chosen, else the newest open one, else the newest.
  const issues = project?.issues ?? []
  const changed =
    (chosen && issues.some((issue) => issue.id === chosen) ? chosen : null) ??
    [...issues].reverse().find((issue) => !issue.closed)?.id ??
    issues[issues.length - 1]?.id ??
    null

  // What the agent's resolve_impact does to documents goes through the app (`issue-runner.ts`).
  useEffect(
    () =>
      lendProjectIssueRunner({
        carry: async (pair, markupIds) => {
          const session = latest.current.session
          if (!session) return 'The PDF app is not ready.'
          const refusal = await carryMarkups(session, pair, markupIds)
          if (!refusal) setTick((n) => n + 1)
          return refusal
        },
        updateClip: (boardId, clipId, pair) =>
          updateBoardClipToRevision(latest.current.boards, boardId, clipId, pair),
      }),
    [],
  )

  // What changed: the rows read again when the project or a document changes (`tick`), with the
  // estimate rows' $ effect from the Estimator's Source changes.
  useEffect(() => {
    if (!changed || !project) return
    let live = true
    void impactSources(latest.current, project, changed).then(async (sources) => {
      if (!live) return
      setNames(sources.names)
      const computed = issueImpactRows({
        project,
        issueId: changed,
        documentOf: (id) =>
          latest.current.session?.get(id)?.document ?? sources.documents.get(id) ?? null,
        projectRecords: latest.current.projectRecords?.(project.documentId) ?? null,
        estimates: sources.estimates,
        boards: sources.boards,
        nameOf: (id) => sources.names.get(id) ?? null,
        indexes: sources.indexes,
        aspects: aspectListFor(drawingTagsStore().getSnapshot()),
      })
      setRows(computed)
      const link = await estimateLinkSource()?.catch(() => null)
      const effects = link?.lineEffects
        ? (estimateId: string, lineIds: readonly string[]) => link.lineEffects!(estimateId, lineIds)
        : null
      if (!effects || !computed.some((row) => row.section === 'estimate')) return
      const priced = await withEstimateEffects(computed, effects)
      if (live) setRows(priced)
    })
    return () => {
      live = false
    }
  }, [changed, project, tick])

  // The Setup section: Auto-setup's update and add rows on the pages the issue brought in, per PDF.
  useEffect(() => {
    if (!changed || !project) return
    let live = true
    void (async () => {
      const groups: IssueSetupGroup[] = []
      const environment = latest.current.autoSetupEnvironment?.() ?? {}
      // The sheet files the issue brought in, one group through the project's store.
      const held = issueProjectStore(latest.current, project)
      const sheets = held
        ? await storeIssueSetup(held.store, project, changed, environment).catch(() => null)
        : null
      if (sheets) groups.push(sheets)
      if (live) setSetupGroups(groups)
    })()
    return () => {
      live = false
    }
  }, [changed, project, tick])

  /** Setup's Apply: the sheets' rows as one Auto-setup undo step, computed again first. */
  const applySetup = async (documentId: string): Promise<void> => {
    const current = setSession.getState().set
    if (!current || !changed) return
    // The project's sheets' group, applied through its store (the tab's, else one made).
    const held = issueProjectStore(latest.current, current)
    if (held && documentId === held.store.viewOf().documentId) {
      const applied = await applyStoreIssueSetup(
        held,
        current,
        changed,
        latest.current.autoSetupEnvironment?.() ?? {},
      )
      if (applied.status === 'nothing') toast.info(applied.message)
      else if (applied.status === 'refused') toast.error(applied.message)
      else {
        const { plan } = applied
        const notify = plan.skipped.length ? toast.warning : toast.success
        notify(
          autoSetupAppliedText(plan.applied, plan.skipped),
          held.open ? { action: { label: 'Undo', onClick: () => held.store.undo() } } : undefined,
        )
        setTick((n) => n + 1)
      }
      return
    }
  }

  // The register as the project's open sheets store has it (its unsaved register steps included):
  // what Edit…, Move… and Delete… change and what the register dialog shows.
  const [registerStore, setRegisterStore] = useState<ProjectSheetStore | null>(null)
  const [, setStoreTick] = useState(0)
  useEffect(() => {
    if (!register || !project) return
    setRegisterStore(openProjectStore(project.documentId))
  }, [register, project?.documentId])
  useEffect(() => registerStore?.subscribe(() => setStoreTick((n) => n + 1)), [registerStore])
  const registerProject =
    project && registerStore && registerStore.projectId() === project.documentId
      ? projectWithStoreRegister(project, registerStore.registerState())
      : project

  /** The project's open sheets store, its sheets opened first when they are not (null: none). */
  const sheetsStore = async (): Promise<ProjectSheetStore | null> => {
    const projectId = setSession.getState().set?.documentId
    if (!projectId) return null
    let store = openProjectStore(projectId)
    if (!store && openProjectSheets({ projectId }))
      store = await waitFor(() => openProjectStore(projectId), PROJECT_STORE_WAIT_MS)
    if (!store) return null
    await store.ready
    setRegisterStore(store)
    return store
  }
  /** A register step's answer: null when done (a toast with Undo), else the refusal. */
  const stepDone = (
    store: ProjectSheetStore,
    result: RegisterStepResult,
    done: string,
  ): string | null => {
    if (result.status === 'refused') return result.message
    if (result.status === 'committed')
      toast.success(done, { action: { label: 'Undo', onClick: () => store.undo() } })
    return null
  }
  const issueName = (issueId: string) =>
    registerStore?.registerState().issues.find((issue) => issue.id === issueId)?.name ?? 'Issue'
  const issueActions: IssueActions = {
    prepare: async () => ((await sheetsStore()) ? null : ISSUE_EDIT_REFUSALS.noStore),
    move: async (issueId, place) => {
      const store = await sheetsStore()
      if (!store) return ISSUE_EDIT_REFUSALS.noStore
      const name = issueName(issueId)
      return stepDone(store, await commitIssueMove(store, issueId, place), `Moved ${name}`)
    },
    edit: async (issueId, edit) => {
      const store = await sheetsStore()
      if (!store) return ISSUE_EDIT_REFUSALS.noStore
      return stepDone(
        store,
        await commitIssueEdit(store, issueId, edit),
        `Saved ${edit.name.trim()}`,
      )
    },
    markupsOn: (pageIds) =>
      registerStore ? registerStore.query.recordRefs({ pageIds }).length : 0,
    delete: async (issueId, markups) => {
      const store = await sheetsStore()
      if (!store) return ISSUE_EDIT_REFUSALS.noStore
      const name = issueName(issueId)
      return stepDone(store, await commitIssueDelete(store, issueId, markups), `Deleted ${name}`)
    },
  }

  // Names for the register dialog.
  useEffect(() => {
    if (!register) return
    void latest.current.library
      .listLibrary()
      .then((entries) => setNames(new Map(entries.map((entry) => [entry.id, entry.name]))))
      .catch(() => {})
  }, [register])

  const pickFiles = async (): Promise<{ fileName: string; bytes: Uint8Array }[] | null> => {
    const picked = await latest.current.files.pickFiles(`${PDF_MIME},${PDF_EXTENSION}`, true)
    if (!picked.length) return null
    return Promise.all(
      picked.map(async (file) => ({
        fileName: file.name,
        bytes: new Uint8Array(await file.arrayBuffer()),
      })),
    )
  }

  /** Opens Bring in issue: the project's and library's PDFs, then the issue recognised among them. */
  const openBringIn = async () => {
    const current = setSession.getState().set
    if (!current) return
    const { library } = latest.current
    const [entries, folders] = await Promise.all([
      library.listLibrary().catch(() => []),
      library.listFolders().catch(() => []),
    ])
    const choices = issueFileChoices(current, entries)
    setBringing({ choices, folders, preselected: [] })
    // The project PDFs recognised as the issue, preselected once read.
    const sheets = new Map<string, (string | null)[]>()
    const store = drawingIndexStore()
    for (const member of current.members) {
      if ((member.kind ?? 'pdf') !== 'pdf' || member.role === 'reference') continue
      const document =
        latest.current.session?.get(member.documentId)?.document ??
        (await setSession.memberDocument(member.documentId).catch(() => null))
      if (document)
        sheets.set(member.documentId, (await issueSheetNumbersOf(document, store)).numbers)
    }
    const preselected = preselectedIssueFiles(current, choices.project, (id) => sheets.get(id))
    if (preselected.length)
      setBringing((shown) => (shown?.choices === choices ? { ...shown, preselected } : shown))
  }

  /**
   * Continue… of Bring in issue: the issue's files through project intake as sheet files of that
   * one issue; What changed opens on it when intake is done. A refusal, or null once intake
   * started.
   */
  const continueIssue = async (input: BringInIssueInput): Promise<string | null> => {
    const current = setSession.getState().set
    if (!current) return 'No project is open.'
    const load = projectSheetsIntake()
    if (!load) return 'Sheets cannot be added here.'
    const { session } = latest.current
    const pdfs: IntakePdf[] = []
    for (const item of input.files) {
      if ('bytes' in item) {
        const { bytes } = item
        pdfs.push({ name: item.fileName, bytes: async () => bytes, size: bytes.byteLength })
        continue
      }
      const document = session ? await openInSession(session, item.documentId) : null
      const bytes = document
        ? await session!.assetBytes(document.source.assetId).catch(() => null)
        : null
      if (!bytes) return `The file of ${item.fileName} is not in this browser’s storage.`
      pdfs.push({ name: item.fileName, bytes: async () => bytes, size: bytes.byteLength })
    }
    const projectId = current.documentId
    const issue = {
      name: input.name,
      ...(input.date && { date: input.date }),
      ...(input.phase && { phase: input.phase }),
      ...(input.place && { place: input.place }),
    }
    void runProjectIntake(projectId, pdfs, load, { issue })
      .then(async (volumes) => {
        if (!volumes) return
        const read = await latest.current.library.readProject(projectId).catch(() => null)
        const key = input.name.trim().toLowerCase()
        const brought = read?.issues?.find((each) => each.name.trim().toLowerCase() === key)
        if (brought) showIssue(brought.id, brought.documentIds[0] ?? null)
      })
      .catch((error: unknown) =>
        toast.error(error instanceof Error && error.message ? error.message : 'Intake failed.'),
      )
    return null
  }

  const showIssue = (issueId: string, documentId: string | null) => {
    setRows(null)
    setChosen(issueId)
    // Read again even when the issue shown does not change (it was already the newest open one).
    setTick((n) => n + 1)
    latest.current.openImpactTab(documentId)
  }

  const resolve = async (row: ImpactRow, action: ImpactAction) => {
    const { session, author, showMarkups } = latest.current
    const current = setSession.getState().set
    if (!current || !changed || !rows) return
    if (row.section === 'takeoff' && session) {
      if (action === 'carried') {
        const refusal = await carryMarkups(session, row.pair, [row.markupId])
        if (refusal) return toast.error(refusal)
      }
      if (action === 'redraw') {
        // The copy on the new revision selected, else the original on the replaced one.
        const newer = await openInSession(session, row.pair.newer.documentId)
        const older = session.get(row.pair.older.documentId)?.document
        const original = older?.records.markups.find((entry) => entry.id === row.markupId)
        const copy =
          newer && original ? findCarriedCopy(newer, row.pair.newer.pageId, original) : null
        if (copy) showMarkups(row.pair.newer.documentId, [copy.id])
        else showMarkups(row.pair.older.documentId, [row.markupId])
      }
    }
    if (row.section === 'boards' && action === 'updated') {
      const refusal = await updateBoardClipToRevision(
        latest.current.boards,
        row.boardId,
        row.clipId,
        row.pair,
      )
      if (refusal) return toast.error(refusal)
    }
    if (row.section === 'boards' && action === 'compared') latest.current.openBoard?.(row.boardId)
    if (row.section === 'estimate' && action === 'accepted')
      latest.current.openEstimate?.(row.estimateId)
    const by = await author()
    const refusal = await setSession.edit((set) =>
      resolveImpactRows(set, changed, rows, [
        { rowId: row.id, action, by, at: new Date().toISOString() },
      ]),
    )
    if (refusal) toast.error(refusal)
    setTick((n) => n + 1)
  }

  const openRow = (row: ImpactRow) => {
    const { showPlace, showMarkups, openEstimate, openBoard, openDesign } = latest.current
    if (row.section === 'estimate') openEstimate?.(row.estimateId)
    else if (row.section === 'boards') openBoard?.(row.boardId)
    else if (row.section === 'model') openDesign?.(row.designId)
    else if (row.section === 'takeoff') showMarkups(row.pair.older.documentId, [row.markupId])
    else if (isSheetFileDocumentId(row.pair.newer.documentId) && row.sheetId) {
      // A sheet file opens in the project's sheets tab (Drawings and Reissued rows).
      const projectId = setSession.getState().set?.documentId
      const refusal = projectId
        ? openRegisterRevision(projectId, row.sheetId, row.pair.newer, {
            showPlace: (place) => showPlace({ ...place, view: null }),
            openProjectSheets,
          })
        : null
      if (refusal) toast.error(refusal)
    } else
      showPlace({
        documentId: row.pair.newer.documentId,
        pageId: row.pair.newer.pageId,
        view: null,
      })
  }

  const exportLog = async (format: 'csv' | 'pdf') => {
    const current = setSession.getState().set
    if (!current) return
    const log = transmittalRows(current, fileNameOf(current))
    const base = `${current.name || 'Project'} transmittal log`
    if (format === 'csv')
      await latest.current.files.saveFile(
        new Blob([transmittalCsv(log)], { type: 'text/csv;charset=utf-8' }),
        `${base}.csv`,
        'text/csv',
      )
    else {
      const { transmittalPdf } = await import('./transmittal-pdf')
      await latest.current.files.saveFile(
        await transmittalPdf(current.name, log),
        `${base}.pdf`,
        'application/pdf',
      )
    }
  }

  /** A revision's file name: its library name, a sheet file's volume and number. */
  const fileNameOf = (current: ProjectDocument) => {
    const sheetFiles = sheetFileRevisionNames(current, (id) => names.get(id))
    return (id: string) => registerFileNameOf(id, names, sheetFiles)
  }

  const firstDocumentOf = (issueId: string) =>
    project ? (issueOf(project, issueId)?.documentIds[0] ?? null) : null

  // Check revision links…: the dialog on the project's open sheets store, its sheets opened first
  // when they are not, like the register's issue actions.
  const [revisionLinks, setRevisionLinks] = useState<{
    target: RevisionLinksTarget
    store: ProjectSheetStore
  } | null>(null)
  const openRevisionLinks = async (target: RevisionLinksTarget) => {
    const store = await sheetsStore()
    if (!store) return void toast.error(ISSUE_EDIT_REFUSALS.noStore)
    setRegister(false)
    setRevisionLinks({ target, store })
    // PW20: opened with no tab of the project, nothing has read the cloud's indexes back yet.
    const sheets = options.projectSheets?.storage
    const indexes = drawingIndexStore()
    if (project && indexes && sheets?.readBackDrawingIndexes)
      void sheets.readBackDrawingIndexes(project.documentId, () =>
        filesWithNoIndex(indexes, registerAssetIds(project.sheets)),
      )
  }
  openRevisionLinksRef.current = openRevisionLinks
  // LR4: asked from Project › Levels and grids, perhaps before the session has read the project.
  const [askedLinks, setAskedLinks] = useState<{
    projectId: string
    target: RevisionLinksTarget
  } | null>(null)
  useEffect(() => {
    if (!askedLinks || askedLinks.projectId !== project?.documentId) return
    setAskedLinks(null)
    void openRevisionLinksRef.current(askedLinks.target)
  }, [askedLinks, project?.documentId])
  const revisionGeometry = useRef<ReturnType<typeof revisionAlignmentDeps>['geometryOf'] | null>(
    null,
  )

  const dialogs = project ? (
    <>
      {revisionLinks && revisionLinks.store.projectId() === project.documentId && (
        <RevisionLinksDialog
          project={projectWithStoreRegister(project, revisionLinks.store.registerState())}
          store={revisionLinks.store}
          target={revisionLinks.target}
          author={options.author}
          {...(options.projectSheets && {
            sheetFile: (sha256: string) =>
              options.projectSheets!.storage.getSheetFile(project.documentId, sha256),
            indexReadBack: () =>
              options.projectSheets!.storage.drawingIndexReadBack?.(project.documentId) ?? null,
            subscribeIndexReadBack: (listener: () => void) =>
              options.projectSheets!.storage.subscribeDrawingIndexReadBack?.(listener) ??
              (() => {}),
          })}
          geometryOf={async (sha256, signal) => {
            const sheets = options.projectSheets
            if (!sheets) return null
            revisionGeometry.current ??= revisionAlignmentDeps({
              projectSheets: sheets.storage,
              readProject: () => Promise.reject(new Error('Not read here.')),
              editProject: sheets.editProject,
            }).geometryOf
            return revisionGeometry.current(project.documentId, sha256, signal)
          }}
          commit={async (fixes, levelEdits) => {
            const store = revisionLinks.store
            const current = setSession.getState().set ?? project
            return stepDone(
              store,
              await commitRevisionLinks(
                {
                  store,
                  project: projectWithStoreRegister(current, store.registerState()),
                  editLevels: async (change) => {
                    // The store's save moved the stored revision on: the edit starts from it.
                    await setSession.catchUp()
                    return setSession.edit(change)
                  },
                },
                fixes,
                levelEdits,
              ),
              'Revision links fixed',
            )
          }}
          onClose={() => setRevisionLinks(null)}
        />
      )}
      {bringing && (
        <BringInIssueDialog
          project={project}
          choices={bringing.choices}
          folders={bringing.folders}
          preselected={bringing.preselected}
          onClose={() => setBringing(null)}
          pickFiles={pickFiles}
          onContinue={continueIssue}
        />
      )}
      {register && registerProject && (
        <DrawingRegisterDialog
          project={registerProject}
          issueActions={issueActions}
          deleteFirst={deleteFirst}
          nameOf={fileNameOf(project)}
          onClose={() => {
            setRegister(false)
            setDeleteFirst(null)
          }}
          openRevision={(ref, sheetId) => {
            const refusal = openRegisterRevision(project.documentId, sheetId, ref, {
              showPlace: (place) => latest.current.showPlace({ ...place, view: null }),
              openProjectSheets,
            })
            if (refusal) toast.error(refusal)
            // A sheet file opens in the project's sheets tab, which the dialog would hide.
            else if (isSheetFileDocumentId(ref.documentId)) setRegister(false)
          }}
          editSheet={(sheetId, change) =>
            void setSession.edit((set) => editRegisterSheet(set, sheetId, change))
          }
          whatChanged={(issueId) => {
            setRegister(false)
            showIssue(issueId, firstDocumentOf(issueId))
          }}
          exportLog={(format) => void exportLog(format)}
          checkRevisionLinks={(issueId) => void openRevisionLinks({ issueId })}
        />
      )}
    </>
  ) : null

  // Open narrative: the received volume's narrative page, when the issue has one.
  const narrativePage = project && changed ? issueNarrative(project, changed).page : null
  const impactPanel = (
    <WhatChangedPanel
      issues={issues.map((issue) => ({ id: issue.id, name: issue.name, closed: !!issue.closed }))}
      issueId={changed}
      onIssue={(issueId) => {
        setRows(null)
        setSetupGroups(null)
        setChosen(issueId)
      }}
      setup={changed ? setupGroups : null}
      applySetup={(documentId) => void applySetup(documentId)}
      rows={changed ? rows : null}
      resolve={(row, action) => void resolve(row, action)}
      open={openRow}
      openNarrative={
        narrativePage ? () => latest.current.showPlace({ ...narrativePage, view: null }) : null
      }
    />
  )

  return {
    dialogs,
    impactPanel,
    bringIn: () => {
      if (setSession.getState().set) void openBringIn()
    },
    openRegister: () => {
      if (setSession.getState().set) setRegister(true)
    },
    checkRevisionLinks: (target = {}) => {
      if (setSession.getState().set) void openRevisionLinks(target)
    },
    checkRevisionLinksOf: (id, target) => setAskedLinks({ projectId: id, target }),
    whatChanged: (issueId) => showIssue(issueId, firstDocumentOf(issueId)),
  }
}
