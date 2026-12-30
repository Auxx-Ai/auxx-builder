/**
 * Auto-setup of the PDF in front, live: computed again when the document changes, when its index
 * run starts or ends, when the drawing index store is written for its file and when any index run
 * moves (the set's other PDFs indexed for links, `environment.index`), at most every
 * `PDF_AUTO_SETUP.recomputeMs`, one read at a time (with the split by discipline offered)
 * (`SerialReads`); the store is read at the cost of what changed (`DocumentIndexReader`, as the
 * Drawing index tile). With it whether the button glows (new work against the work last seen in
 * this browser) and whether the glow still moves (for `glowAnimateMs` after new work appears).
 *
 * **Through the sheet store**: the index is the document's store's (`autoSetupIndexOf`: on a
 * project's sheets tab the loaded sheets' own files, joined so rows name the tab's pages), a write
 * for any of those files computes again, the store's capabilities choose the steps (SG3) and a
 * recompute that changed nothing keeps the setup it had (`sameAutoSetup`: no render for it).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PDF_AUTO_SETUP } from '../../config/pdf-policy'
import { useQuietState } from '../../ui/lib/quiet-state'
import { DocumentIndexReader } from '../drawing-index/index-view'
import { SerialReads, useDrawingIndexStore } from '../drawing-index/use-drawing-index'
import type { ProjectDocument } from '../../persistence/project-document'
import type { PdfDocument } from '../model/document'
import { volumeSplitOffer } from '../volume-split/offer'
import { levelMergeOffer } from './level-merge-offer'
import {
  type AutoSetup,
  autoSetupOf,
  autoSetupWorkSignature,
  loadAutoSetup,
  sameAutoSetup,
} from './model'
import { autoSetupIsNew, autoSetupSeenMemory, type AutoSetupSeenMemory } from './seen'
import type { AutoSetupEnvironment } from './step'
import { autoSetupFileKeys, autoSetupIndexOf, watchAutoSetupWrites } from './store-index'
import { recomputeThrottle } from './throttle'

export interface AutoSetupLive {
  /** Null until the first read, and with no PDF. */
  setup: AutoSetup | null
  /** New work the user has not seen: the button glows (AS2, AS3). */
  glow: boolean
  /** The glow's hue still moves (the first `glowAnimateMs` of new work). */
  animate: boolean
  /**
   * The user saw the work (opened the popover): the glow goes. `andNext` (after Apply): the work
   * computed next is seen too, so what Apply left unticked does not glow again.
   */
  markSeen(andNext?: boolean): void
}

let sharedMemory: AutoSetupSeenMemory | null = null

export function useAutoSetup({
  document,
  indexing,
  environment,
  memory,
  projects,
}: {
  document: PdfDocument | null
  /** The index's run of the document is going. */
  indexing: boolean
  environment?: AutoSetupEnvironment
  memory?: AutoSetupSeenMemory
  /**
   * The projects' reads and edits (the shared set editor): the split by discipline reads the PDF's
   * home project through it and is computed again after a project edit (a split, its undo).
   */
  projects?: {
    read(id: string): Promise<ProjectDocument>
    subscribe(listener: (id: string) => void): () => void
  }
}): AutoSetupLive {
  const store = useDrawingIndexStore()
  const reader = useMemo(() => (store ? new DocumentIndexReader(store) : null), [store])
  const [setup, setSetup] = useQuietState<AutoSetup | null>(null)
  const reads = useRef<SerialReads | null>(null)
  const latest = useRef({ document, indexing, environment, reader, projects })
  latest.current = { document, indexing, environment, reader, projects }

  useEffect(() => {
    const serial = new SerialReads()
    reads.current = serial
    return () => {
      serial.dispose()
      if (reads.current === serial) reads.current = null
    }
  }, [])

  // One recompute at most every `recomputeMs`: the first at once, the rest at the end of the wait.
  const throttle = useMemo(
    () =>
      recomputeThrottle(() => {
        reads.current?.request(async (signal) => {
          const {
            document: current,
            indexing: running,
            environment: lent,
            reader: read,
            projects: projectReads,
          } = latest.current
          if (!current) {
            setSetup(null)
            return
          }
          const sheets = lent?.sheets?.(current.documentId) ?? null
          const capabilities = sheets?.capabilities ?? null
          const index = await autoSetupIndexOf(current, sheets, read, signal)
          const data = await loadAutoSetup(current, index, lent, { signal, capabilities })
          // The split by discipline: its home project read only when the index finds two or more
          // groups.
          const split = await volumeSplitOffer(current, index, {
            ...(lent?.library && { library: lent.library }),
            ...(projectReads && { readProject: (id: string) => projectReads.read(id) }),
            indexing: running,
          }).catch(() => null)
          // Levels of the home project that look like one.
          const levelMerge = await levelMergeOffer(current.documentId, {
            ...(lent?.library && { library: lent.library }),
            ...(projectReads && { readProject: (id: string) => projectReads.read(id) }),
            projectId: sheets?.projectId() ?? null,
          }).catch(() => null)
          if (signal.aborted) return
          const next = autoSetupOf({
            document: current,
            index,
            data,
            indexing: running,
            split,
            levelMerge,
            capabilities,
          })
          setSetup((previous) => (sameAutoSetup(previous, next) ? previous : next))
        })
      }, PDF_AUTO_SETUP.recomputeMs),
    [],
  )
  const schedule = throttle.schedule
  // `cancel` forgets the waiting run, so a remount (StrictMode) schedules again.
  useEffect(() => () => throttle.cancel(), [throttle])

  // The document, its run or the store changed: again.
  useEffect(() => {
    if (!document) setSetup(null)
    schedule()
  }, [document, indexing, reader, schedule])
  // The store written for one of the document's files (a project's sheet files): again.
  const fileKeys = useRef<ReadonlySet<string>>(new Set())
  const lentSheets = environment?.sheets
  fileKeys.current = useMemo(
    () =>
      document
        ? autoSetupFileKeys(lentSheets?.(document.documentId) ?? null, document)
        : new Set<string>(),
    [document, lentSheets],
  )
  useEffect(
    () => (store ? watchAutoSetupWrites(store, () => fileKeys.current, schedule) : undefined),
    [store, schedule],
  )

  // A run moved (the set's other PDFs indexed for links, AS8; their writes are other files): again.
  const runs = environment?.index
  useEffect(() => runs?.subscribe(schedule), [runs, schedule])
  // A project edited (a split or its undo; a merge or a dismissal): again.
  useEffect(() => projects?.subscribe(() => schedule()), [projects, schedule])

  // New work (AS3): against the signature last seen for the document in this browser.
  const seenMemory = useMemo(() => {
    if (memory) return memory
    sharedMemory ??= autoSetupSeenMemory()
    return sharedMemory
  }, [memory])
  const [seenTick, setSeenTick] = useState(0)
  const shown = setup && setup.documentId === document?.documentId ? setup : null
  const signature = autoSetupWorkSignature(shown)
  // `seenTick`: read the memory again after markSeen.
  const seen = useMemo(
    () => (shown ? seenMemory.seen(shown.documentId) : null),
    [shown?.documentId, seenMemory, seenTick],
  )
  // After Apply the next computed work counts as seen too.
  const seenNext = useRef<{ documentId: string; signature: string } | null>(null)
  useEffect(() => {
    const next = seenNext.current
    if (!shown || !next || next.documentId !== shown.documentId) return
    if (signature === next.signature) return
    seenNext.current = null
    seenMemory.markSeen(shown.documentId, signature)
    setSeenTick((n) => n + 1)
  }, [shown, signature, seenMemory])
  const glow = !!shown && !seenNext.current && autoSetupIsNew(shown.count, signature, seen)
  const [animating, setAnimating] = useState<string | null>(null)
  useEffect(() => {
    if (!glow) return
    setAnimating(signature)
    const done = setTimeout(
      () => setAnimating((current) => (current === signature ? null : current)),
      PDF_AUTO_SETUP.glowAnimateMs,
    )
    return () => clearTimeout(done)
  }, [glow, signature])
  const markSeen = useCallback(
    (andNext = false) => {
      if (!shown) return
      const current = autoSetupWorkSignature(shown)
      seenMemory.markSeen(shown.documentId, current)
      seenNext.current = andNext ? { documentId: shown.documentId, signature: current } : null
      setSeenTick((n) => n + 1)
    },
    [shown, seenMemory],
  )

  return { setup: shown, glow, animate: glow && animating === signature, markSeen }
}
