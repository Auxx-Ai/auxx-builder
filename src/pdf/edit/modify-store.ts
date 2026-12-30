/**
 * The running modify tool of one presentation (PDF-2 brief, P2-j): which tool runs, its machine
 * state, and the last message (a refusal or a note). Written by `beginPdfMarkupModify` (P2-m's Edit
 * menu and the `MV`, `CO`, `RO`, `RE`, `MM`, `DM`, `AR`, `TR`, `SP`, `OF`, `AL`, `FL` chords) and
 * by the tool overlay; read by the overlay and by P2-m's action bar (prompt, Cancel, Accept).
 * Session state: never saved, no undo entry. Array's count and mode, Copy's From and Multiple,
 * Mirror's Copy switch, Trim/Extend's Repeat, Single and Multi, Align's Repeat, Split's mode (Split
 * or Knife), Offset's options and the hosted tools' modes (`pdfToolModes`) are remembered between
 * runs here.
 */
import { useSyncExternalStore } from 'react'
import type { ArrayOptions } from '../../editor/actions/tools/array'
import type { CopyOptions } from '../../editor/actions/tools/copy-options'
import type { MirrorAxis } from '../../editor/actions/tools/mirror'
import {
  beginMarkupModify,
  type MarkupModifyRemembered,
  type MarkupModifySession,
  markupModifyArray,
  markupModifyCopy,
  markupModifyFillet,
  markupModifyKey,
  markupModifyLineSwitches,
  markupModifyMirrorAxis,
  markupModifyMirrorCopy,
  markupModifyOffset,
  type PdfSplitMode,
  type PdfTrimOptions,
  markupModifyPrompt,
  markupModifyTitle,
  markupModifyTyped,
} from './modify-session'
import type { MarkupModifyContext, PdfMarkupModifyTool } from './modify-target'
import type { MarkupModifyStitch } from './stitch-modify'
import type { MoveTyped } from '../../editor/actions/tools/move-destination'
import type { OffsetOptions } from '../../editor/actions/tools/offset-options'
import type { PdfFilletMode } from './fillet'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfSelectionStore } from '../interaction/selection'
import type { PdfToolModeMemory } from '../tools/tool-mode-memory'

export interface PdfModifyState {
  session: MarkupModifySession | null
  /** A refusal or note of the last step; empty for none. */
  message: string
}

const IDLE: PdfModifyState = Object.freeze({ session: null, message: '' })

export interface PdfModifyStore {
  get(): PdfModifyState
  set(state: PdfModifyState): void
  subscribe(listener: () => void): () => void
  /** The values the next run starts with (Array's count and mode, Mirror's Copy). */
  remembered: MarkupModifyRemembered
  /**
   * The stitched plan the tools edit across while Stitch is on, read at each step; set by the app
   * for its active tab. Absent or null: one page.
   */
  stitch?: () => MarkupModifyStitch | null
}

export function createPdfModifyStore(): PdfModifyStore {
  let state = IDLE
  const listeners = new Set<() => void>()
  return {
    remembered: {},
    get: () => state,
    set(next) {
      if (next.session === state.session && next.message === state.message) return
      state = next
      for (const listener of [...listeners]) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

const stores = new Map<string, PdfModifyStore>()

/** The modify tool store of presentation `presentationId`, created on first use. */
export function pdfModifyStore(presentationId: string): PdfModifyStore {
  let store = stores.get(presentationId)
  if (!store) {
    store = createPdfModifyStore()
    stores.set(presentationId, store)
  }
  return store
}

/** The view's hosted tools' modes (`PdfToolContext.toolModes`), kept in `store.remembered`. */
export function pdfToolModes(store: PdfModifyStore): PdfToolModeMemory {
  return {
    get: (tool) => store.remembered.toolModes?.[tool] ?? null,
    set: (tool, mode) => {
      const toolModes = { ...store.remembered.toolModes, [tool]: mode }
      store.remembered = { ...store.remembered, toolModes }
    },
  }
}

export function releasePdfModifyStore(presentationId: string): void {
  stores.delete(presentationId)
}

export function usePdfModifyState(store: PdfModifyStore | null | undefined): PdfModifyState {
  const source = store ?? { subscribe: () => () => {}, get: () => IDLE }
  return useSyncExternalStore(source.subscribe, source.get, source.get)
}

/** What starting or stepping a tool needs: the document now, the selection and the command port. */
export interface PdfModifyHost {
  store: PdfModifyStore
  selection: PdfSelectionStore
  context(): MarkupModifyContext
  run: PdfRunCommand
}

/** The host's context with the store's stitched plan, when one is on. */
export function pdfModifyContext(
  host: Pick<PdfModifyHost, 'store' | 'context'>,
): MarkupModifyContext {
  const context = host.context()
  const stitch = context.targets ? null : (host.store.stitch?.() ?? null)
  return stitch ? { ...context, stitch } : context
}

/**
 * Starts Move, Copy, Rotate, Scale, Mirror or Array on the selection (`MV`, `CO`, `RO`, `RE`,
 * `MM`, `DM`, `AR`).
 */
export function beginPdfMarkupModify(host: PdfModifyHost, tool: PdfMarkupModifyTool): void {
  const step = beginMarkupModify(tool, pdfModifyContext(host), host.store.remembered)
  host.store.set({ session: step.session, message: step.error ?? '' })
}

/** Ends the running tool without an edit (Cancel). */
export function cancelPdfMarkupModify(store: PdfModifyStore): void {
  store.set(IDLE)
}

/**
 * Enter (Accept) or Escape on the running tool; false when there is no tool or it does not take
 * the key. A commit runs as one undo step and selects its result.
 */
export function pdfMarkupModifyKey(host: PdfModifyHost, key: 'enter' | 'escape'): boolean {
  const session = host.store.get().session
  if (!session) return false
  const step = markupModifyKey(session, key, pdfModifyContext(host))
  if (!step) return false
  applyPdfModifyStep(host, step)
  return true
}

/** Holds a typed value of the action bar's badge (distance and angle, degrees, factor). */
export function setPdfMarkupModifyTyped(
  store: PdfModifyStore,
  value: { move?: MoveTyped; degrees?: number | null; factor?: number | null },
): void {
  const { session, message } = store.get()
  if (session) store.set({ session: markupModifyTyped(session, value), message })
}

/** Array's count and Spacing or Fit, for the running Array and the next one. */
export function setPdfMarkupModifyArray(store: PdfModifyStore, array: ArrayOptions): void {
  store.remembered = { ...store.remembered, array }
  const { session, message } = store.get()
  if (session) store.set({ session: markupModifyArray(session, array), message })
}

/** Mirror's Copy switch, for the running Mirror and the next one. */
export function setPdfMarkupModifyMirrorCopy(store: PdfModifyStore, copy: boolean): void {
  store.remembered = { ...store.remembered, mirrorCopy: copy }
  const { session, message } = store.get()
  if (session) store.set({ session: markupModifyMirrorCopy(session, copy), message })
}

/** Mirror's axis mode (Pick or Draw), for the running Mirror (`MM` and `DM` pick it at start). */
export function setPdfMarkupModifyMirrorAxis(store: PdfModifyStore, axis: MirrorAxis): void {
  const { session, message } = store.get()
  if (session) store.set({ session: markupModifyMirrorAxis(session, axis), message })
}

/** Copy's From and Multiple, for the running Copy and the next one. */
export function setPdfMarkupModifyCopy(store: PdfModifyStore, copy: CopyOptions): void {
  store.remembered = { ...store.remembered, copy }
  const { session, message } = store.get()
  if (session) store.set({ session: markupModifyCopy(session, copy), message })
}

/**
 * Trim/Extend's Repeat, Single and Multi, or Align's Repeat, for the running tool and the next one
 * of its kind.
 */
export function setPdfMarkupModifyLineSwitches(
  store: PdfModifyStore,
  change: Partial<PdfTrimOptions>,
): void {
  const { session, message } = store.get()
  if (!session || (session.tool !== 'trim' && session.tool !== 'align')) return
  const next = markupModifyLineSwitches(session, change)
  if (next.tool === 'trim') store.remembered = { ...store.remembered, trim: next.options }
  if (next.tool === 'align') store.remembered = { ...store.remembered, alignRepeat: next.repeat }
  store.set({ session: next, message })
}

/**
 * Split's mode (Split or Knife): remembered for the next Split, and the running Split starts over
 * in it (a cut or pick so far is dropped).
 */
export function setPdfMarkupModifySplitMode(host: PdfModifyHost, mode: PdfSplitMode): void {
  const { store } = host
  store.remembered = { ...store.remembered, splitMode: mode }
  const session = store.get().session
  if (!session || (session.tool !== 'split' && session.tool !== 'knife')) return
  if ((session.tool === 'knife') === (mode === 'knife')) return
  const step = beginMarkupModify(mode, pdfModifyContext(host), store.remembered)
  store.set({ session: step.session, message: step.error ?? '' })
}

/** Offset's mode, Copy and distance (page mm, or `real` in measurement units), for this run and the next. */
export function setPdfMarkupModifyOffset(
  store: PdfModifyStore,
  change: { mode?: OffsetOptions['mode']; copy?: boolean; distanceMm?: number; real?: number },
): void {
  const { session, message } = store.get()
  if (!session || session.tool !== 'offset') return
  const next = markupModifyOffset(session, change)
  rememberOffset(store, next)
  store.set({ session: next, message })
}

/** Fillet/Chamfer's mode and size (page mm, or `real` in measurement units), for this run and the next. */
export function setPdfMarkupModifyFillet(
  store: PdfModifyStore,
  change: { mode?: PdfFilletMode; sizeMm?: number; real?: number },
): void {
  const { session, message } = store.get()
  if (!session || session.tool !== 'fillet') return
  const next = markupModifyFillet(session, change)
  if (next.tool === 'fillet')
    store.remembered = {
      ...store.remembered,
      fillet: { mode: next.mode, sizeMm: next.sizeMm, typedReal: next.typedReal },
    }
  store.set({ session: next, message })
}

/** Keeps Offset's options for the next run. */
function rememberOffset(store: PdfModifyStore, session: MarkupModifySession | null): void {
  if (session?.tool === 'offset')
    store.remembered = {
      ...store.remembered,
      offset: { options: { ...session.options, typed: false }, typedReal: session.typedReal },
    }
}

/** Runs a step's commit, selects its result, and stores the next state (idle when done). */
export function applyPdfModifyStep(
  host: PdfModifyHost,
  step: {
    session: MarkupModifySession
    commit?: { mutation: Parameters<PdfRunCommand>[0]; selectIds: readonly string[] }
    done?: boolean
    error?: string
  },
): void {
  const message = step.error ?? ''
  if (step.commit) {
    const refusal = host.run(step.commit.mutation)
    if (refusal) {
      host.store.set({ session: host.store.get().session, message: refusal })
      return
    }
    host.selection.select(step.commit.selectIds)
  }
  rememberOffset(host.store, step.session)
  if (step.done) {
    host.store.set({ session: null, message })
    return
  }
  host.store.set({ session: step.session, message })
}

/** The action bar's prompt and title of the running tool; null when none runs. */
export function pdfModifyStatus(
  state: PdfModifyState,
): { title: string; prompt: string; message: string } | null {
  if (!state.session) return null
  return {
    title: markupModifyTitle(state.session.tool),
    prompt: markupModifyPrompt(state.session),
    message: state.message,
  }
}
