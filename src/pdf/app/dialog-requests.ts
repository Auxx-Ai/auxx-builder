/**
 * The PDF app's dialog requests: what each of its dialogs opens on, or whether it is open, in one
 * store instead of a `useState` per dialog in `pdf-app.tsx`. The store is plain TypeScript (get,
 * set, subscribe per key) so that `PA-4` can make it a runtime cell; the root reads each request
 * through `useDialogRequest`, whose setter behaves as `useState`'s: a value or a function of the
 * previous one, and no render when the value is the same (`Object.is`).
 */
import { useSyncExternalStore } from 'react'
import type { PasteViewTargets } from '../clipboard/paste-views'
import type { PdfCountPointTarget } from '../commands/count-points'
import type { PdfAlignPagesRequest } from '../compare/align-pages-model'
import type { CopyTakeoffDialogRequest } from '../drawing-index/copy-takeoff-dialog'
import type { ViewRef } from '../drawing-index/view-fits'
import type { FormDataReport } from '../forms/form-data-transfer'
import type { PageLabelScan, PdfPageRegion } from '../labels'
import type {
  PdfCalibrateDialogRequest,
  PdfCopyScaleRequest,
  PdfDetectScalesRequest,
} from '../measure/ui'
import type { OverlayRow } from '../overlay'
import type { PinnedNoteRequest } from '../project/add-note-dialog'
import type { PdfSignaturesDialogRequest } from '../signatures/dialog/signatures-dialog'
import type { ConditionDialogRequest, ConditionReuseRequest } from '../takeoff'
import type { ApplyTemplateRequest } from '../template/apply-dialog'
import type { TemplateSaveRequest } from '../template/save-template-dialog'
import type { PdfTypesDialogRequest } from '../types-dialog/types-dialog-model'
import type { PdfHiddenRuleRequest } from './hidden-rule-dialog'
import type { PdfPasteSheetsRequest } from './pdf-paste-special'
import type { ProjectRevisionAlignTarget } from './project-revision-align'
import type { TakeoffImportRequest } from './takeoff-import-dialog'

/** Each dialog's request: what it opens on, or whether it is open; null or false: closed. */
export interface DialogRequests {
  /** The Statuses dialog is open. */
  statusesOpen: boolean
  /** Page labels from region: the drawn region and its text read, or null. */
  labelsRequest: {
    documentId: string
    region: PdfPageRegion
    scan: PageLabelScan
  } | null
  /** Markup › Links › Batch Link: the dialog is open. */
  batchLinkOpen: boolean
  /** Document › Align pages…: the pair the dialog shows, or null. */
  alignRequest: PdfAlignPagesRequest | null
  /** Align… of a project's revision flag: the revision whose alignment to confirm. */
  revisionAlign: ProjectRevisionAlignTarget | null
  /** File › Add to project: the dialog is open for the active PDF. */
  addToProjectOpen: boolean
  /** The view a two-point pick fits to the project grid (Drawing index › Pick fit…). */
  fitPick: ViewRef | null
  /** The overlay dialog's starting rows, or null. */
  overlayRows: OverlayRow[] | null
  /** Sets › Slip sheet…: the dialog is open. */
  slipSheetOpen: boolean
  /** File › Import › Form data's report. */
  formDataReportShown: FormDataReport | null
  /** File › Export: the dialog is open. */
  exportOpen: boolean
  /** File › New PDF: the dialog is open. */
  newOpen: boolean
  /** Aligned to selected sheets…: the picker as it was opened. */
  pasteSheets: PdfPasteSheetsRequest | null
  /** Levels… of Aligned to selected levels: the targets the Level picker dialog lists. */
  pasteLevelsTargets: PasteViewTargets | null
  /** Calibrate (its request). */
  calibrateRequest: PdfCalibrateDialogRequest | null
  /** Scales. */
  scalesOpen: boolean
  hiddenRuleRequest: PdfHiddenRuleRequest | null
  copyScaleRequest: PdfCopyScaleRequest | null
  /** Copy takeoff to pages: its dialog. */
  copyTakeoffRequest: CopyTakeoffDialogRequest | null
  detectRequest: PdfDetectScalesRequest | null
  /** Headers and footers: the dialog is open. */
  headerFootersOpen: boolean
  /** The Types dialog: what it opens on; null: closed. */
  typesDialog: PdfTypesDialogRequest | null
  /** The Signatures dialog: what it opens on, and whether its Done arms the Signature tool. */
  signaturesDialog: {
    request: PdfSignaturesDialogRequest
    armOnDone: boolean
  } | null
  /** The Zone sets dialog. */
  zoneSetsOpen: boolean
  /** The category set the Categories dialog opens on (Edit categories…, Manage categories…). */
  zoneSetsAt: string | null
  /** Takeoff: the condition dialog. */
  conditionDialog: ConditionDialogRequest | null
  /** Move to condition's question: the items going, until a condition is picked. */
  countMoveRequest: PdfCountPointTarget | null
  /** Add note… pinned to a sheet or a condition. */
  pinnedNote: PinnedNoteRequest | null
  /** Import conditions…, condition templates and Conditions for new PDFs. */
  conditionReuse: ConditionReuseRequest | null
  /** Save as template… / Update template… */
  templateSave: TemplateSaveRequest | null
  /** Apply template… and "None this time" for the next PDF created. */
  applyTemplate: ApplyTemplateRequest | null
  /** Import takeoff project: the dialog's request. */
  takeoffImport: TakeoffImportRequest | null
  /**
   * Images that become pages wait here for the page size dialog: a new PDF of them, or pages
   * inserted into `documentId` at `index` (`done`: the added page ids).
   */
  imagePages: {
    files: readonly File[]
    target:
      | { kind: 'open' }
      | {
          kind: 'insert'
          documentId: string
          index: number
          done(ids: string[] | null): void
        }
  } | null
}

export type DialogRequestKey = keyof DialogRequests

/** A new value, or one made from the previous value (as `useState`'s `SetStateAction`). */
export type DialogRequestUpdate<T> = T | ((previous: T) => T)

/** A dialog request's setter: the same shape as `useState`'s (`Dispatch<SetStateAction<T>>`). */
export type DialogRequestSetter<T> = (update: DialogRequestUpdate<T>) => void

/** Every dialog closed: the values the root's `useState`s started with. */
export function closedDialogRequests(): DialogRequests {
  return {
    statusesOpen: false,
    labelsRequest: null,
    batchLinkOpen: false,
    alignRequest: null,
    revisionAlign: null,
    addToProjectOpen: false,
    fitPick: null,
    overlayRows: null,
    slipSheetOpen: false,
    formDataReportShown: null,
    exportOpen: false,
    newOpen: false,
    pasteSheets: null,
    pasteLevelsTargets: null,
    calibrateRequest: null,
    scalesOpen: false,
    hiddenRuleRequest: null,
    copyScaleRequest: null,
    copyTakeoffRequest: null,
    detectRequest: null,
    headerFootersOpen: false,
    typesDialog: null,
    signaturesDialog: null,
    zoneSetsOpen: false,
    zoneSetsAt: null,
    conditionDialog: null,
    countMoveRequest: null,
    pinnedNote: null,
    conditionReuse: null,
    templateSave: null,
    applyTemplate: null,
    takeoffImport: null,
    imagePages: null,
  }
}

export interface DialogRequestStore {
  get<K extends DialogRequestKey>(key: K): DialogRequests[K]
  /** Sets `key`'s request; listeners of `key` hear it unless the value is the same (`Object.is`). */
  set<K extends DialogRequestKey>(key: K, update: DialogRequestUpdate<DialogRequests[K]>): void
  /** Listens to `key`'s changes; returns the unsubscribe. */
  subscribe(key: DialogRequestKey, listener: () => void): () => void
  /** `key`'s setter, one function per key for the store's life (as `useState`'s is stable). */
  setter<K extends DialogRequestKey>(key: K): DialogRequestSetter<DialogRequests[K]>
  /** `key`'s subscribe for `useSyncExternalStore`, one function per key. */
  subscriber(key: DialogRequestKey): (listener: () => void) => () => void
}

/** A store of every dialog's request, all closed (or `initial`'s where given). */
export function createDialogRequests(initial: Partial<DialogRequests> = {}): DialogRequestStore {
  const values: DialogRequests = { ...closedDialogRequests(), ...initial }
  const listeners = new Map<DialogRequestKey, Set<() => void>>()
  const setters = new Map<DialogRequestKey, unknown>()
  const subscribers = new Map<DialogRequestKey, (listener: () => void) => () => void>()
  const store: DialogRequestStore = {
    get: (key) => values[key],
    set(key, update) {
      const previous = values[key]
      const next =
        typeof update === 'function'
          ? (update as (previous: DialogRequests[typeof key]) => DialogRequests[typeof key])(
              previous,
            )
          : update
      if (Object.is(previous, next)) return
      values[key] = next
      for (const listener of [...(listeners.get(key) ?? [])]) listener()
    },
    subscribe(key, listener) {
      const held = listeners.get(key) ?? new Set<() => void>()
      listeners.set(key, held)
      held.add(listener)
      return () => {
        held.delete(listener)
      }
    },
    setter<K extends DialogRequestKey>(key: K) {
      let setter = setters.get(key) as DialogRequestSetter<DialogRequests[K]> | undefined
      if (!setter) {
        setter = (update) => store.set(key, update)
        setters.set(key, setter)
      }
      return setter
    },
    subscriber(key) {
      let subscribe = subscribers.get(key)
      if (!subscribe) {
        subscribe = (listener) => store.subscribe(key, listener)
        subscribers.set(key, subscribe)
      }
      return subscribe
    },
  }
  return store
}

/**
 * `key`'s request and its setter, in place of `const [x, setX] = useState(...)`: the component
 * renders when `key` changes, the setter takes a value or an update function and is stable.
 */
export function useDialogRequest<K extends DialogRequestKey>(
  store: DialogRequestStore,
  key: K,
): [DialogRequests[K], DialogRequestSetter<DialogRequests[K]>] {
  const read = () => store.get(key)
  const value = useSyncExternalStore(store.subscriber(key), read, read)
  return [value, store.setter(key)]
}
