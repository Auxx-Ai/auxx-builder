/**
 * Revision links (rework RL20 to RL26): one scroll of sheets, each pair of drawings filling the
 * view with its fixes pinned above it, gaps left empty. "Per view" shows one to three pairs at a
 * time and a pair collapses to its line. Nothing changes before Apply, which writes every pending
 * fix as one undo step (`commit`). The rows are worked out on the register with the pending fixes
 * applied (`applyRevisionLinkFixes`), so a fix shows at once. The pair at the top of the scroll is
 * the selected one, which the keys act on.
 *
 * Not here yet: dragging a thumbnail onto a row, clicking grid bubbles (Align by grids takes the two
 * farthest shared crossings), the changed ink of "Not aligned (36 % changed)".
 */
import { Check, ChevronDown, ChevronUp } from 'lucide-react'
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useSyncExternalStore,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react'
import { levelMappingOf } from '../../../persistence/level-shifts'
import { RevisionLinkSheetFile } from './revision-link-pictures'
import type { ProjectDocument } from '../../../persistence/project-document'
import type { DrawingIndexReadBack } from '../../../persistence/project-sheet-storage'
import { sheetFileOfPage } from '../../../persistence/sheet-file-ref'
import { Button } from '../../../ui/components/button'
import { Dialog, DialogContent } from '../../../ui/components/dialog'
import { DialogNav } from '../../../ui/components/dialog-nav'
import { Kbd, KbdSubmit } from '../../../ui/components/kbd'
import { PressedButtons } from '../../../ui/components/pressed-buttons'
import { SectionToolbarSearch } from '../../../ui/components/section-toolbar'
import { Slider } from '../../../ui/components/slider'
import { Spinner } from '../../../ui/components/spinner'
import { DialogActions, DialogMessages } from '../../../ui/editor-dialog-frame'
import { useConfirm } from '../../../ui/hooks/use-confirm'
import { RecordPicker, type RecordPickerGroup } from '../../../ui/record-picker'
import { drawingIndexStore } from '../../drawing-index/cache'
import type { SheetStore } from '../../store/types'
import type { RevisionPageGeometry } from '../align'
import {
  defaultIssuePair,
  indexReadBackText,
  isRegisterPair,
  issuesNewestFirst,
  nextOpenRevisionLinkRow,
  pendingFixesByRow,
  revisionLinkRowKey,
  revisionLinkSharedNumbers,
  shownRevisionLinkRows,
  suggestedCrossings,
  withFix,
} from './dialog-model'
import {
  applyRevisionLinkFixes,
  type RevisionLinkFix,
  type RevisionMarkupsChoice,
} from './link-fixes'
import { RevisionLinkPicker } from './revision-link-picker'
import {
  RevisionLinkPairRow,
  type RevisionLinkRename,
  type RevisionLinkRowActions,
  useStableActions,
} from './revision-link-row'
import { RevisionLinkSheets } from './revision-link-sheets'
import {
  applyLevelEdits,
  type LevelEdit,
  RevisionLinksLevelsTab,
} from './revision-links-levels-tab'
import {
  isRevisionLinkProblem,
  orderedIssuePair,
  readRevisionLinkIndex,
  type RevisionLinkIndex,
  revisionLinkCandidates,
  type RevisionLinkRow,
  type RevisionLinkSide,
  revisionLinkRows,
} from './rows'

export interface RevisionLinksTarget {
  /** The newer issue it opens on; absent: the latest. */
  issueId?: string | null
  /** The sheet whose row is selected. */
  sheetId?: string | null
  /** The tab it opens on; absent: Sheets. */
  tab?: 'sheets' | 'levels'
}

export interface RevisionLinksDialogProps {
  /** The project with the register as the store has it. */
  project: ProjectDocument
  store: Pick<SheetStore, 'indexDocumentOf' | 'indexOf' | 'query'>
  target: RevisionLinksTarget
  /** A sheet file's alignment geometry; null: it cannot be read. */
  geometryOf(sha256: string, signal: AbortSignal): Promise<RevisionPageGeometry | null>
  /** The person's author name (a confirmed alignment's). */
  author(): Promise<string>
  /** A sheet file's bytes, for a sheet with no stored picture (PW20). */
  sheetFile?(sha256: string): Promise<Blob | null>
  /** The cloud's drawing indexes still being read on this device (PW20); null: none is. */
  indexReadBack?(): DrawingIndexReadBack | null
  subscribeIndexReadBack?(listener: () => void): () => void
  /** Writes the fixes and the Levels tab's edits; the refusal, or null. */
  commit(
    fixes: readonly RevisionLinkFix[],
    levelEdits: readonly LevelEdit[],
  ): Promise<string | null>
  onClose(): void
}

const newFixSheetId = () => `sheet-${crypto.randomUUID()}`
const noSubscription = () => () => {}
const NO_FIXES: readonly RevisionLinkFix[] = []

export function RevisionLinksDialog(props: RevisionLinksDialogProps) {
  const { store, target } = props
  // The register as the dialog opened on it: the caller's prop is a new object on every render, and
  // Apply checks the store's register anyway.
  const [project] = useState(props.project)
  // One function for the dialog's life: the pictures of a row look at it again when it changes.
  const [sheetFile] = useState(() => props.sheetFile ?? null)
  const [confirm, ConfirmDialog] = useConfirm()
  const start = useMemo(() => defaultIssuePair(project, target.issueId), [])
  const [newerId, setNewerId] = useState(start?.newer ?? '')
  const [olderId, setOlderId] = useState(start?.older ?? '')
  const [tab, setTab] = useState<'sheets' | 'levels'>(target.tab ?? 'sheets')
  const [filter, setFilter] = useState<'problems' | 'all'>('problems')
  const [search, setSearch] = useState('')
  const [fixes, setFixes] = useState<RevisionLinkFix[]>([])
  const [levelEdits, setLevelEdits] = useState<LevelEdit[]>([])
  const pendingCount = fixes.length + levelEdits.length
  const [error, setError] = useState<string | null>(null)
  const [overlay, setOverlay] = useState(false)
  const [opacity, setOpacity] = useState(0.7)
  const [perView, setPerView] = useState<'1' | '2' | '3'>('1')
  /** Pairs collapsed to their line, by `revisionLinkRowKey`: for this opening of the dialog. */
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  /** The row Link to another sheet is open for, and the button it opens at. */
  const [linking, setLinking] = useState<{ row: RevisionLinkRow; anchor: Element } | null>(null)
  const [renaming, setRenaming] = useState<RevisionLinkRename | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)
  const [index, setIndex] = useState<RevisionLinkIndex | null>(null)
  const [indexRead, setIndexRead] = useState(false)
  const root = useRef<HTMLDivElement | null>(null)
  /** The selected pair is brought to the top once rendered (opening, a key, a step, a fix). */
  const wantScroll = useRef(true)
  const [, renderForScroll] = useReducer((count: number) => count + 1, 0)
  const bringSelected = () => {
    wantScroll.current = true
    renderForScroll()
  }
  const advanceFrom = useRef<{ key: string; at: number } | null>(null)

  const issues = useMemo(() => issuesNewestFirst(project), [project])
  const issueGroups = useMemo<RecordPickerGroup[]>(
    () => [
      {
        id: 'issues',
        options: issues.map((issue) => ({
          value: issue.id,
          title: issue.name,
          secondary: issue.date,
        })),
      },
    ],
    [issues],
  )
  const [newer, older] = useMemo(
    () => orderedIssuePair(project, newerId, olderId),
    [project, newerId, olderId],
  )
  const nameOf = (issueId: string) => issues.find((issue) => issue.id === issueId)?.name ?? ''
  const newerName = nameOf(newer)
  const olderName = nameOf(older)

  // The drawing index of the two issues, read after the rows are up (suggestions and grids).
  const { indexDocumentOf } = store
  // PW20: what is still coming from the cloud is said, and read again once it has come.
  const readBack = useSyncExternalStore(props.subscribeIndexReadBack ?? noSubscription, () =>
    indexReadBackText(props.indexReadBack?.() ?? null),
  )
  const indexArriving = readBack.running
  useEffect(() => {
    const abort = new AbortController()
    setIndexRead(false)
    void readRevisionLinkIndex(
      { indexDocumentOf },
      drawingIndexStore(),
      project,
      newer,
      older,
      abort.signal,
    ).then(
      (read) => {
        if (abort.signal.aborted) return
        bringSelected()
        setIndex(read)
        setIndexRead(true)
      },
      () => {
        if (!abort.signal.aborted) setIndexRead(true)
      },
    )
    return () => abort.abort()
    // The pair decides; the store's methods are read as they are.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, newer, older, indexArriving])

  // The register as Apply would leave it.
  const preview = useMemo(() => {
    // The Levels tab's edits too: the sheets pair again on the mapped levels (RL14).
    const leveled = applyLevelEdits(project, levelEdits)
    const base = typeof leveled === 'string' ? project : leveled
    const applied = applyRevisionLinkFixes(base, fixes)
    return applied.ok ? applied.project : base
  }, [project, fixes, levelEdits])
  const markupCounts = useMemo(() => {
    const counts = new Map<string, number>()
    try {
      for (const row of store.query.markups())
        counts.set(row.ref.pageId, (counts.get(row.ref.pageId) ?? 0) + 1)
    } catch {
      /* no counts then */
    }
    return counts
  }, [store])
  const levelMapping = useMemo(() => levelMappingOf(preview), [preview])
  const rows = useMemo(
    () =>
      revisionLinkRows(preview, newer, older, index, {
        all: true,
        levelMapping,
        markupCountOf: (side) => markupCounts.get(side.pageId) ?? 0,
      }),
    [preview, newer, older, index, markupCounts, levelMapping],
  )
  const shown = useMemo(
    () =>
      shownRevisionLinkRows(rows, {
        filter,
        search,
        fixes,
        keepSheetId: target.sheetId ?? null,
      }),
    [rows, filter, search, fixes, target.sheetId],
  )
  const pendingByRow = useMemo(() => pendingFixesByRow(shown, fixes), [shown, fixes])
  const sharesNumber = useMemo(() => revisionLinkSharedNumbers(preview.sheets), [preview])
  const problems = useMemo(() => rows.filter(isRevisionLinkProblem).length, [rows])
  const linkedCount = useMemo(() => rows.filter((row) => row.newer).length, [rows])

  // The selected row: by id, else the row now holding its newer page, else the first.
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const lastPage = useRef<string | null>(null)
  const selected = useMemo(() => {
    const byId = shown.find((row) => row.id === selectedId)
    if (byId) return byId
    const samePage = lastPage.current && shown.find((row) => row.newer?.pageId === lastPage.current)
    if (samePage) return samePage
    if (selectedId === null && target.sheetId) {
      const wanted = shown.find(
        (row) => row.newer?.sheetId === target.sheetId || row.older?.sheetId === target.sheetId,
      )
      if (wanted) return wanted
    }
    return shown[0] ?? null
  }, [shown, selectedId, target.sheetId])
  lastPage.current = selected?.newer?.pageId ?? lastPage.current
  const shownRef = useRef(shown)
  shownRef.current = shown
  const goTo = (rowId: string) => {
    bringSelected()
    setSelectedId(rowId)
  }
  const toggleCollapsed = (row: RevisionLinkRow) => {
    const key = revisionLinkRowKey(row)
    bringSelected()
    setSelectedId(row.id)
    setCollapsed((current) => {
      const next = new Set(current)
      if (!next.delete(key)) next.add(key)
      return next
    })
  }
  const allCollapsed = useMemo(
    () => shown.length > 0 && shown.every((row) => collapsed.has(revisionLinkRowKey(row))),
    [shown, collapsed],
  )
  const toggleAllCollapsed = () => {
    bringSelected()
    setCollapsed(allCollapsed ? new Set() : new Set(shown.map(revisionLinkRowKey)))
  }
  const candidates = useMemo(
    () =>
      linking?.row.newer
        ? revisionLinkCandidates(preview, linking.row.newer, newer, older, index, { levelMapping })
        : [],
    [linking, preview, newer, older, index, levelMapping],
  )

  // ── The fixes ──

  const refocus = () => root.current?.focus({ preventScroll: true })
  /** `from`: the view goes on from this row to the next one still to look at (RL24). */
  const addFix = useCallback(
    (fix: RevisionLinkFix, from?: RevisionLinkRow) => {
      setFixes((current) => {
        const next = withFix(current, fix)
        const applied = applyRevisionLinkFixes(project, next)
        if (!applied.ok) {
          setError(applied.reason)
          advanceFrom.current = null
          return current
        }
        setError(null)
        return next
      })
      if (from)
        advanceFrom.current = {
          key: revisionLinkRowKey(from),
          at: shownRef.current.findIndex((row) => row.id === from.id),
        }
    },
    [project],
  )
  const removeFix = (fix: RevisionLinkFix) => {
    setFixes((current) => current.filter((each) => each !== fix))
    setError(null)
  }
  const refOf = (side: RevisionLinkSide) => ({
    documentId: side.documentId,
    pageId: side.pageId,
  })
  const newSheet = (row: RevisionLinkRow) => {
    if (row.newer)
      addFix({ kind: 'new-sheet', revision: refOf(row.newer), newSheetId: newFixSheetId() }, row)
  }
  const link = (row: RevisionLinkRow, toSheetId: string) => {
    if (row.newer) addFix({ kind: 'link', revision: refOf(row.newer), toSheetId }, row)
  }
  const accept = (row: RevisionLinkRow) => {
    if (row.status === 'suggested' && row.older) link(row, row.older.sheetId)
  }
  const startRename = (row: RevisionLinkRow) => {
    const side = row.newer ?? row.older
    if (!side) return
    const sheet = preview.sheets?.find((each) => each.id === side.sheetId)
    setRenaming({
      sheetId: side.sheetId,
      number: sheet?.number ?? side.number,
      title: sheet?.title ?? side.title ?? '',
    })
  }
  const finishRename = () => {
    if (!renaming) return
    const sheet = preview.sheets?.find((each) => each.id === renaming.sheetId)
    const number = renaming.number.trim()
    const title = renaming.title.trim()
    setRenaming(null)
    refocus()
    if (!sheet || (number === sheet.number && title === (sheet.title ?? ''))) return
    addFix({
      kind: 'rename',
      sheetId: renaming.sheetId,
      ...(number !== sheet.number ? { number } : {}),
      ...(title !== (sheet.title ?? '') ? { title } : {}),
    })
  }

  const geometry = useRef(new Map<string, Promise<RevisionPageGeometry | null>>())
  const abort = useRef(new AbortController())
  useEffect(() => {
    const controller = abort.current
    return () => controller.abort()
  }, [])
  const geometryOfSha = (sha256: string) => {
    let held = geometry.current.get(sha256)
    if (!held) {
      held = props.geometryOf(sha256, abort.current.signal)
      geometry.current.set(sha256, held)
    }
    return held
  }
  const shaOf = (side: RevisionLinkSide) =>
    preview.sheets
      ?.find((sheet) => sheet.id === side.sheetId)
      ?.revisions.find((revision) => revision.pageId === side.pageId)?.sha256 ??
    sheetFileOfPage(side.documentId, side.pageId)?.sha256 ??
    null
  const geometryOfRow = useCallback(
    async (row: RevisionLinkRow) => {
      if (!row.older || !row.newer) return null
      const [olderSha, newerSha] = [shaOf(row.older), shaOf(row.newer)]
      if (!olderSha || !newerSha) return null
      const [first, second] = await Promise.all([geometryOfSha(olderSha), geometryOfSha(newerSha)])
      return first && second ? { older: first, newer: second } : null
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [preview],
  )
  /** The alignment fix's input: the revision and the one right before it in its chain. */
  const alignInput = async (row: RevisionLinkRow) => {
    if (!isRegisterPair(row)) return 'Link the revision to this sheet first.'
    const sheet = preview.sheets?.find((each) => each.id === row.newer.sheetId)
    const before = sheet?.revisions[row.newer.revisionIndex - 1]
    if (!before) return 'This sheet has no earlier revision to align with.'
    const [newerSha, beforeSha] = [shaOf(row.newer), before.sha256]
    if (!newerSha || !beforeSha)
      return 'Only revisions received as sheet files can be aligned here.'
    const [olderGeometry, newerGeometry, by] = await Promise.all([
      geometryOfSha(beforeSha),
      geometryOfSha(newerSha),
      props.author(),
    ])
    if (!olderGeometry || !newerGeometry) return 'The sheet files could not be read.'
    return {
      revision: refOf(row.newer),
      olderPageId: before.pageId,
      older: olderGeometry,
      newer: newerGeometry,
      by,
    }
  }
  const align = async (row: RevisionLinkRow, how: 'frame' | 'grids') => {
    setBusy(row.id)
    setError(null)
    try {
      const input = await alignInput(row)
      if (typeof input === 'string') return setError(input)
      if (how === 'frame') return addFix({ kind: 'align-frame', ...input }, row)
      const crossings = suggestedCrossings(input.older, input.newer)
      if (!crossings) return setError('These revisions show fewer than two crossings in common.')
      addFix({ kind: 'align-grids', crossings, ...input }, row)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(null)
      refocus()
    }
  }
  const markupChoiceOf = (row: RevisionLinkRow): RevisionMarkupsChoice => {
    if (!row.newer) return 'follow'
    const pending = fixes.find(
      (fix) => fix.kind === 'markups' && fix.revision.pageId === row.newer!.pageId,
    )
    if (pending?.kind === 'markups') return pending.choice
    return row.alignment === 'failed' ? 'stay' : 'follow'
  }
  const toggleMarkups = (row: RevisionLinkRow) => {
    if (!row.newer || !isRegisterPair(row)) return
    const pending = fixes.find(
      (fix) => fix.kind === 'markups' && fix.revision.pageId === row.newer!.pageId,
    )
    if (pending) return removeFix(pending)
    addFix({
      kind: 'markups',
      revision: refOf(row.newer),
      choice: markupChoiceOf(row) === 'stay' ? 'follow' : 'stay',
    })
  }

  // A fix can take away the button that made it: the keys stay with the dialog.
  useEffect(() => {
    if (fixes.length) refocus()
  }, [fixes])
  // The picker gone, the keys are the dialog's again.
  const wasLinking = useRef(false)
  useEffect(() => {
    if (wasLinking.current && !linking) refocus()
    wasLinking.current = !!linking
  }, [linking])
  // After a fix, on to the next row still to look at.
  useLayoutEffect(() => {
    const from = advanceFrom.current
    if (!from) return
    advanceFrom.current = null
    const next = nextOpenRevisionLinkRow(shown, from.key, from.at, fixes)
    if (next) goTo(next.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fixes])

  // ── Keys ──

  const move = (step: number) => {
    if (!shown.length) return
    const at = selected ? shown.indexOf(selected) : -1
    const next = shown[Math.max(0, Math.min(shown.length - 1, at + step))]
    if (next) goTo(next.id)
  }
  /** The row's Link button (the row is on screen: a key brings it there), else the dialog. */
  const startLinkByKey = (row: RevisionLinkRow) => {
    const box = root.current
    if (!box) return
    const button = box.querySelector(
      `[data-revision-link-id="${CSS.escape(row.id)}"] [data-revision-link-picker]`,
    )
    setLinking({ row, anchor: button ?? box })
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (tab !== 'sheets' && !(event.metaKey || event.ctrlKey)) return
    if (target.closest('input, textarea, [cmdk-root]')) return
    if (event.metaKey || event.ctrlKey) {
      if (event.key === 'Enter') {
        event.preventDefault()
        void apply()
      }
      return
    }
    if (event.altKey) return
    const onButton = !!target.closest('button')
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
    const run = (action: () => void) => {
      event.preventDefault()
      event.stopPropagation()
      action()
    }
    if (key === 'ArrowDown') return run(() => move(1))
    if (key === 'ArrowUp') return run(() => move(-1))
    if (key === ' ' && !onButton) return run(() => setOverlay((was) => !was))
    if (key === 'c' && event.shiftKey) return run(toggleAllCollapsed)
    if (!selected) return
    if (key === 'c') return run(() => toggleCollapsed(selected))
    if (key === 'Enter' && !onButton) return run(() => accept(selected))
    if (key === 'n') return run(() => newSheet(selected))
    if (key === 'r') return run(() => startRename(selected))
    if (key === 'f') return run(() => void align(selected, 'frame'))
    if (key === 'g') return run(() => void align(selected, 'grids'))
    if (key === 'm') return run(() => toggleMarkups(selected))
    if (key === 'l' && selected.newer) return run(() => startLinkByKey(selected))
  }

  // ── Apply, Cancel ──

  async function apply() {
    if (!pendingCount || applying) return
    setApplying(true)
    setError(null)
    // A step that fails to read is answered as a refusal; anything else must not leave Apply stuck.
    const refusal = await props
      .commit(fixes, levelEdits)
      .catch((failure: unknown) =>
        failure instanceof Error ? failure.message : 'The fixes could not be applied.',
      )
    setApplying(false)
    if (refusal) setError(refusal)
    else props.onClose()
  }
  const cancel = async () => {
    if (pendingCount) {
      const leave = await confirm({
        title: 'Discard the fixes?',
        description: `${pendingCount} ${pendingCount === 1 ? 'fix has' : 'fixes have'} not been applied.`,
        confirmText: 'Discard',
        cancelText: 'Keep editing',
      })
      if (!leave) return
    }
    props.onClose()
  }

  const numberOf = useCallback(
    (sheetId: string) => preview.sheets?.find((sheet) => sheet.id === sheetId)?.number ?? null,
    [preview],
  )
  const renameOf = (sheetId: string | undefined) => {
    const fix = fixes.find((each) => each.kind === 'rename' && each.sheetId === sheetId)
    return fix?.kind === 'rename' ? fix.title : undefined
  }

  const rowActions = useStableActions<RevisionLinkRowActions>({
    select: (row) => setSelectedId(row.id),
    toggleCollapsed,
    removeFix,
    accept,
    newSheet,
    startLink: (row, anchor) => setLinking({ row, anchor }),
    startRename,
    align: (row, how) => void align(row, how),
    toggleMarkups,
    changeRename: setRenaming,
    finishRename,
    cancelRename: () => {
      setRenaming(null)
      refocus()
    },
  })

  const onlyOne = !start
  const atSelected = selected ? shown.indexOf(selected) : -1
  const emptyMessage = onlyOne ? (
    <p className="panel-empty p-6 text-center">
      The project needs two issues to check revision links.
    </p>
  ) : newer === older ? (
    <p className="panel-empty p-6 text-center">Pick two different issues.</p>
  ) : !shown.length ? (
    <p className="panel-empty flex items-center justify-center gap-1 p-6 text-center">
      {search ? (
        'No sheet matches the search.'
      ) : filter === 'problems' ? (
        <>
          <Check className="size-4" />
          {`All ${linkedCount} sheets linked`}
        </>
      ) : (
        'These issues have no sheets.'
      )}
    </p>
  ) : null
  return (
    <RevisionLinkSheetFile.Provider value={sheetFile}>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) void cancel()
        }}
      >
        <DialogContent
          className="w-full max-w-none"
          innerClassName="flex h-[calc(100dvh-2.5rem)] flex-col p-0"
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            root.current?.focus()
          }}
          data-testid="revision-links-dialog"
        >
          <div
            ref={root}
            tabIndex={-1}
            className="flex min-h-0 flex-1 flex-col outline-none"
            onKeyDown={onKeyDown}
          >
            <DialogNav
              title="Revision links"
              description="Which sheet each revision of an issue belongs to, and the fixes for those that are wrong."
              heading="Revision links"
              crumbs={[
                {
                  label: 'Sheets',
                  active: tab === 'sheets',
                  onClick: () => {
                    // The scroll comes back at its start: to the selected pair, which the keys act on.
                    if (tab !== 'sheets') bringSelected()
                    setTab('sheets')
                  },
                },
                { label: 'Levels', active: tab === 'levels', onClick: () => setTab('levels') },
              ]}
              actions={
                <div className="flex items-center gap-2">
                  <RecordPicker
                    aria-label="Newer issue"
                    look="bar"
                    className="w-32"
                    groups={issueGroups}
                    value={newerId}
                    onValueChange={(value) => {
                      bringSelected()
                      setNewerId(value)
                    }}
                    searchPlaceholder="Search issues…"
                  />
                  <span className="text-xs text-muted-foreground">against</span>
                  <RecordPicker
                    aria-label="Older issue"
                    look="bar"
                    className="w-32"
                    groups={issueGroups}
                    value={olderId}
                    onValueChange={(value) => {
                      bringSelected()
                      setOlderId(value)
                    }}
                    searchPlaceholder="Search issues…"
                  />
                  {tab === 'sheets' && (
                    <>
                      <PressedButtons
                        label="Rows"
                        value={filter}
                        onValueChange={(value) => {
                          bringSelected()
                          setFilter(value)
                        }}
                        options={[
                          { value: 'problems', label: `Problems only (${problems})` },
                          { value: 'all', label: 'All sheets' },
                        ]}
                      />
                      <div className="w-44">
                        <SectionToolbarSearch
                          aria-label="Search rows by number or title"
                          placeholder="Search number or title"
                          value={search}
                          onChange={(event) => setSearch(event.target.value)}
                        />
                      </div>
                    </>
                  )}
                </div>
              }
            />
            {tab === 'levels' ? (
              <RevisionLinksLevelsTab
                project={project}
                store={store}
                newerIssueId={newer}
                olderIssueId={older}
                pending={levelEdits}
                onChange={setLevelEdits}
              />
            ) : (
              <RevisionLinkSheets
                rows={emptyMessage ? [] : shown}
                selectedIndex={emptyMessage ? -1 : atSelected}
                collapsed={collapsed}
                perView={perView}
                wantScroll={wantScroll}
                empty={emptyMessage}
                onTopRow={setSelectedId}
                onFocusLost={refocus}
                renderRow={(row, at, measure) => {
                  const side = row.newer ?? row.older
                  const isSelected = row.id === selected?.id
                  return (
                    <RevisionLinkPairRow
                      key={revisionLinkRowKey(row)}
                      row={row}
                      index={at}
                      total={shown.length}
                      isSelected={isSelected}
                      closed={collapsed.has(revisionLinkRowKey(row))}
                      perView={perView}
                      pending={pendingByRow.get(row.id) ?? NO_FIXES}
                      renamedTitle={renameOf(side?.sheetId)}
                      numberShared={!!row.newer && sharesNumber(row.newer)}
                      numberOf={numberOf}
                      editing={isSelected && renaming?.sheetId === side?.sheetId ? renaming : null}
                      busy={busy === row.id}
                      markupChoice={markupChoiceOf(row)}
                      project={preview}
                      store={store}
                      olderName={olderName}
                      newerName={newerName}
                      overlay={overlay}
                      opacity={opacity}
                      geometryOfRow={geometryOfRow}
                      measure={measure}
                      actions={rowActions}
                    />
                  )
                }}
              />
            )}
            <DialogActions className="sm:flex-col sm:items-stretch">
              <DialogMessages error={error} />
              <div className="flex flex-wrap items-center justify-end gap-2 py-0.5">
                {tab === 'sheets' && (
                  <div className="mr-auto flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="tabular-nums" data-revision-link-position>
                      {atSelected >= 0 ? `${atSelected + 1} of ${shown.length}` : ''}
                    </span>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="Previous sheet"
                      title="Previous sheet (↑)"
                      onClick={() => move(-1)}
                    >
                      <ChevronUp />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="Next sheet"
                      title="Next sheet (↓)"
                      onClick={() => move(1)}
                    >
                      <ChevronDown />
                    </Button>
                    <PressedButtons
                      label="Drawings"
                      value={overlay ? 'overlay' : 'side'}
                      onValueChange={(value) => setOverlay(value === 'overlay')}
                      options={[
                        { value: 'side', label: 'Side by side' },
                        { value: 'overlay', label: 'Overlay' },
                      ]}
                    />
                    {overlay && (
                      <Slider
                        aria-label="Opacity of the older sheet"
                        wrapperClassName="w-28 flex-none"
                        fraction={opacity}
                        bubble={`${Math.round(opacity * 100)}%`}
                        min={0}
                        max={1}
                        step={0.05}
                        value={opacity}
                        onChange={(event) => setOpacity(Number(event.target.value))}
                      />
                    )}
                    <span>Per view</span>
                    <PressedButtons
                      label="Pairs per view"
                      value={perView}
                      onValueChange={(value) => {
                        bringSelected()
                        setPerView(value)
                      }}
                      options={[
                        { value: '1', label: '1' },
                        { value: '2', label: '2' },
                        { value: '3', label: '3' },
                      ]}
                    />
                    <Button
                      variant="ghost"
                      size="xs"
                      disabled={!shown.length}
                      title="⇧C"
                      data-revision-link-collapse-all
                      onClick={toggleAllCollapsed}
                    >
                      {allCollapsed ? 'Expand all' : 'Collapse all'}
                    </Button>
                    {readBack.text ? (
                      <span
                        className="flex items-center gap-1"
                        data-revision-links-index-read-back
                        title="Suggestions and sheets found so far come from what has arrived."
                      >
                        {readBack.running && <Spinner className="size-3" />} {readBack.text}
                      </span>
                    ) : (
                      !indexRead && (
                        <span className="flex items-center gap-1">
                          <Spinner className="size-3" /> Reading the drawing index…
                        </span>
                      )
                    )}
                  </div>
                )}
                <Button variant="ghost" size="sm" onClick={() => void cancel()}>
                  Cancel <Kbd shortcut="esc" variant="ghost" size="sm" />
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!pendingCount || applying}
                  data-dialog-submit
                  data-testid="revision-links-apply"
                  onClick={() => void apply()}
                >
                  {pendingCount
                    ? `Apply ${pendingCount} ${pendingCount === 1 ? 'fix' : 'fixes'}`
                    : 'Apply'}
                  <KbdSubmit variant="outline" size="sm" />
                </Button>
              </div>
            </DialogActions>
          </div>
          {linking?.row.newer && (
            <RevisionLinkPicker
              anchor={linking.anchor}
              newer={linking.row.newer}
              candidates={candidates}
              discipline={
                preview.sheets?.find((sheet) => sheet.id === linking.row.newer?.sheetId)?.discipline
              }
              olderName={olderName}
              newerName={newerName}
              issues={issues}
              onPick={(sheetId) => {
                link(linking.row, sheetId)
                setLinking(null)
              }}
              onClose={() => setLinking(null)}
            />
          )}
          <ConfirmDialog />
        </DialogContent>
      </Dialog>
    </RevisionLinkSheetFile.Provider>
  )
}
