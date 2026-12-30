import type { DisplayPreferences } from '../units/display'
import type { LengthUnit, ParseLengthResult } from '../units/length'
import { MeasurementDraft } from '../units/measurement-draft'

/** What the measurement fields read of the document they edit (the design has all of it). */
export interface MeasuredDocument {
  readonly preferences: DisplayPreferences
  readonly revisionId: string
  readonly parentRevisionId?: string | null
}

/** The physical design: everything except display preferences and revision IDs. */
const physicalContext = (document: MeasuredDocument): string => {
  const {
    preferences: _preferences,
    revisionId: _revisionId,
    parentRevisionId: _parentRevisionId,
    ...context
  } = document
  return JSON.stringify(context)
}

/**
 * The one stale rule of every measurement draft (Q16): a draft opened on `base` is stale on `current`
 * when the physical design changed in between (another edit, an undo or a redo). A change of display
 * units or rounding alone is not stale. The draft keeps the unit context it opened with, so its bare
 * numbers are parsed in the units the user saw while typing and never reinterpreted in the new ones
 * (measurement walkthrough U03). A stale draft reports `STALE_DRAFT_MESSAGE` and applies nothing.
 */
export function draftIsStale(base: MeasuredDocument, current: MeasuredDocument): boolean {
  return (
    base.revisionId !== current.revisionId && physicalContext(base) !== physicalContext(current)
  )
}

/**
 * What a measurement field (`LengthInput`, the canvas badges) reads of the document it edits: the
 * display units, the revision a draft opens on, and the document's stale rule. The design passes
 * `designMeasurementContext(document)` (stale under `draftIsStale`); another document kind (the PDF
 * editor) supplies its own, so the fields need no design record.
 */
export interface MeasurementContext {
  readonly preferences: DisplayPreferences
  readonly revisionId: string
  /** Whether a draft opened on `base` is stale on this context. */
  isStale(base: MeasurementContext): boolean
}

/**
 * A field's source: the design (`document`, unchanged call sites) or any document's `context`; give
 * exactly one (`context` wins). Both optional rather than a union so props spread through generic
 * helpers (`withoutKey`) keep type-checking.
 */
export interface MeasurementSource {
  document?: MeasuredDocument
  context?: MeasurementContext
}

const designOfContext = new WeakMap<MeasurementContext, MeasuredDocument>()
const contextOfDesign = new WeakMap<MeasuredDocument, MeasurementContext>()

/** The design's measurement context: one object per document, stale under `draftIsStale`. */
export function designMeasurementContext(document: MeasuredDocument): MeasurementContext {
  const cached = contextOfDesign.get(document)
  if (cached) return cached
  const context: MeasurementContext = {
    get preferences() {
      return document.preferences
    },
    get revisionId() {
      return document.revisionId
    },
    isStale: (base) => {
      const baseDesign = designOfContext.get(base)
      return baseDesign
        ? draftIsStale(baseDesign, document)
        : base.revisionId !== document.revisionId
    },
  }
  designOfContext.set(context, document)
  contextOfDesign.set(document, context)
  return context
}

const fixedContexts = new Map<string, MeasurementContext>()

/**
 * A measurement context with no document behind it (never stale), for a paper length field whose
 * caller holds only the design's paper format.
 */
export function paperFormatMeasurementContext(paper: {
  units: 'mm' | 'in' | 'pt'
  notation?: DisplayPreferences['imperialNotation']
}): MeasurementContext {
  const key = `${paper.units}:${paper.notation ?? ''}`
  let context = fixedContexts.get(key)
  if (!context) {
    const preferences: DisplayPreferences = {
      displayUnits: paper.units === 'in' ? 'imperial' : 'metric',
      ...(paper.notation ? { imperialNotation: paper.notation } : {}),
    }
    context = { preferences, revisionId: '', isStale: () => false }
    fixedContexts.set(key, context)
  }
  return context
}

/** The context of a field's source. */
export function measurementContextOf(source: MeasurementSource): MeasurementContext {
  if (source.context) return source.context
  if (!source.document) throw new Error('A measurement field needs a document or a context.')
  return designMeasurementContext(source.document)
}

/** Revision a `MeasurementDraft` opened on `base` is evaluated against under `draftIsStale`. */
export const draftRevision = (
  draft: MeasurementDraft,
  base: MeasuredDocument,
  current: MeasuredDocument,
): string => (draftIsStale(base, current) ? current.revisionId : draft.baseRevisionId)

/** `draftRevision` over measurement contexts: the same rule for any document kind. */
export const contextDraftRevision = (
  draft: MeasurementDraft,
  base: MeasurementContext,
  current: MeasurementContext,
): string => (current.isStale(base) ? current.revisionId : draft.baseRevisionId)

/** Commits a length draft through `apply`; returns the error to show, or null once it closed. */
export function commitLengthDraft(
  draft: MeasurementDraft,
  revision: string,
  apply: (mm: number) => string | null,
  validate?: (mm: number) => string | null,
): string | null {
  const result = draft.commit(revision, apply, validate)
  return result.status === 'invalid' || result.status === 'stale' ? result.error : null
}

/** Placeholder of a field whose selected items differ (multi-selection inspector, Mixed). */
export const MIXED_PLACEHOLDER = 'Mixed'

/**
 * Opens a length draft of a field showing `value`, or of a Mixed field (`value` undefined): a Mixed
 * draft starts from empty text and has no original length, so leaving it untouched (or emptied)
 * is `no-change` and writes nothing, while any typed length, even one equal to an item's value,
 * commits.
 */
export function openLengthDraft(
  revisionId: string,
  value: number | undefined,
  text: string,
  defaultUnit: LengthUnit,
  /** A paper field's parser (`parsePaperLength`); `parseLength` in `defaultUnit` otherwise. */
  parse?: (text: string) => ParseLengthResult,
): MeasurementDraft {
  return value === undefined
    ? new MeasurementDraft(revisionId, Number.NaN, '', defaultUnit, parse)
    : new MeasurementDraft(revisionId, value, text, defaultUnit, parse)
}

export type MeasurementCommitReason = 'enter' | 'tab' | 'blur'
type MeasurementCloseReason = 'enter' | 'escape' | 'blur'

/**
 * How a measurement field lives and which keys it owns.
 *
 * - `row`: an always-present inspector input. It shows `displayText` until a draft opens (on focus
 *   when `openOnFocus`, otherwise on the first change), commits on Enter or blur, cancels on Escape
 *   and returns to `displayText` afterwards. Tab is left to the browser, so it blurs and commits.
 *   Escape also leaves the field (`escapeLeavesField`): it is always there and takes every Escape
 *   while focused, so without that the next Escape never reached the editor to clear the selection.
 * - `editor`: an input mounted for one edit (canvas badges and distance helpers). Its draft is open
 *   from the start; Enter and blur commit, Escape cancels, Tab commits and calls `onAdvance`. It is
 *   closed once committed or cancelled.
 *
 * Both stop exactly the keys they act on (Enter, Escape, and Tab where it advances) from reaching
 * the window; every other key propagates. The editor shortcuts already ignore keys typed into text
 * fields, so typing never triggers them, while shortcuts meant to work from a field (command search
 * with ⌘/Ctrl K, capture-phase tool keys) keep working.
 */
export interface MeasurementFieldOptions {
  lifecycle: 'row' | 'editor'
  /** Row: text shown while no draft is open. Editor: initial draft text. */
  displayText: string
  /** Row only: open the draft on focus with the then-current `displayText`. */
  openOnFocus?: boolean
  /** Row only: a draft opened with this text. */
  onOpen?: (text: string) => void
  /** Called on every focus, after any draft opened. */
  onFocus?: () => void
  /** The draft text changed. */
  onText?: (text: string) => void
  /** Applies the draft text: an error keeps the draft open and shows it, null closes the draft. */
  commit: (text: string, reason: MeasurementCommitReason) => string | null
  /** Escape discarded the draft. */
  onCancel?: () => void
  /** Editor only: the field closed after Enter, Escape or a committing blur. */
  onClose?: (reason: MeasurementCloseReason) => void
  /** Editor only: Tab committed; move to the next (or previous) field. */
  onAdvance?: (reverse: boolean) => void
}

export interface MeasurementKeyEffect {
  preventDefault: boolean
  stopPropagation: boolean
  action: 'commit' | 'cancel' | 'advance' | null
}

/** Key ownership per lifecycle; see `MeasurementFieldOptions`. */
export function measurementKeyEffect(
  lifecycle: MeasurementFieldOptions['lifecycle'],
  key: string,
): MeasurementKeyEffect {
  const editor = lifecycle === 'editor'
  if (key === 'Escape') return { preventDefault: true, stopPropagation: true, action: 'cancel' }
  if (key === 'Enter') return { preventDefault: true, stopPropagation: true, action: 'commit' }
  if (key === 'Tab' && editor)
    return { preventDefault: true, stopPropagation: true, action: 'advance' }
  return { preventDefault: false, stopPropagation: false, action: null }
}

/**
 * Whether a key's effect ends with the focus leaving the field: Escape in a `row`. An `editor`
 * unmounts itself instead.
 */
export const escapeLeavesField = (
  lifecycle: MeasurementFieldOptions['lifecycle'],
  effect: MeasurementKeyEffect,
): boolean => lifecycle === 'row' && effect.action === 'cancel'

/**
 * Draft state of one measurement field, independent of React. `text` is null while a row field
 * shows its display text; `closed` is set once an editor committed or cancelled, which makes Enter
 * followed by blur (or Escape followed by blur) apply at most once.
 */
export class MeasurementFieldSession {
  text: string | null
  error: string | null = null
  closed = false
  constructor(private readonly options: () => MeasurementFieldOptions) {
    const initial = options()
    this.text = initial.lifecycle === 'editor' ? initial.displayText : null
  }
  private get editor() {
    return this.options().lifecycle === 'editor'
  }
  /** Row fields: open a draft frozen at the current display text unless one is open. */
  private open() {
    if (this.editor || this.text !== null) return
    const { displayText, onOpen } = this.options()
    onOpen?.(displayText)
    this.text = displayText
  }
  focus(): void {
    const options = this.options()
    if (options.openOnFocus) this.open()
    options.onFocus?.()
  }
  change(text: string): void {
    if (this.options().openOnFocus) this.open()
    this.text = text
    this.error = null
    this.options().onText?.(text)
  }
  /** Applies the draft. Returns true when the field has nothing left to apply. */
  commit(reason: MeasurementCommitReason): boolean {
    if (this.editor ? this.closed : this.text === null) return true
    const error = this.options().commit(this.text ?? '', reason)
    if (error) {
      this.error = error
      return false
    }
    this.error = null
    if (this.editor) this.closed = true
    else this.text = null
    return true
  }
  cancel(): void {
    if (this.editor) this.closed = true
    else this.text = null
    this.error = null
    this.options().onCancel?.()
  }
  blur(): void {
    if (this.editor) {
      if (!this.closed && this.commit('blur')) this.options().onClose?.('blur')
    } else this.commit('blur')
  }
  /** Runs one keydown; the caller applies `preventDefault`/`stopPropagation` from the effect. */
  key(key: string, shiftKey: boolean): MeasurementKeyEffect {
    const effect = measurementKeyEffect(this.options().lifecycle, key)
    if (effect.action === 'cancel') {
      this.cancel()
      if (this.editor) this.options().onClose?.('escape')
    } else if (effect.action === 'commit') {
      if (this.commit('enter') && this.editor) this.options().onClose?.('enter')
    } else if (effect.action === 'advance') {
      if (this.commit('tab')) this.options().onAdvance?.(shiftKey)
    }
    return effect
  }
}
