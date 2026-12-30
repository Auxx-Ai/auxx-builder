/**
 * Tabs and documents (pdf-app-split.md wave 2): the sheet stores core, the active tab's
 * derivations, the document and tab lifecycles' shared holders, the file commands, leaving the app,
 * and the per-tab view maps as `tabCell`s. React-free; `use-tabs-documents.tsx` renders it and
 * holds the React effects (with their exact dependency arrays).
 *
 * - The sheet stores are the root's (`useSheetStores`); the feature reaches them through
 *   `runtime.refs.sheetStores`, set by `useSheetStoresCore` as soon as they are made.
 * - What it reads but does not own (the session, the workspace operations, dialog setters, the
 *   shell's callbacks) comes from `deps()` at call time.
 */
import { cellSetter, type Setter, settableCell } from '../../../../../runtime/core/cell-setter'
import type { StoreCell } from '../../../../../runtime/core/store'
import type { Platform } from '../../../../../platform/platform'
import {
  newProjectSheetsTabId,
  projectOfSheetsTab,
} from '../../../../../shell/project-sheets-route'
import type { toast } from '../../../../../ui/components/sonner'
import type { CloudDocumentView } from '../../../../../ui/cloud-document'
import type { useConfirm } from '../../../../../ui/hooks/use-confirm'
import type { RecentKind } from '../../../../../ui/recent-documents'
import type { FormLinkContext } from '../../../../forms/links'
import type { PdfDocument } from '../../../../model/document'
import type { PdfReaderHandle, PdfSession } from '../../../../session/pdf-session'
import { fileSheetQuery } from '../../../../store/file-query'
import type { SheetQuery } from '../../../../store/types'
import { NO_TAKEOFF_FILTERS, type TakeoffFilters } from '../../../../takeoff'
import { type CategoryFilters, NO_CATEGORY_FILTERS } from '../../../../takeoff/category-filters'
import type { TakeoffPageScope } from '../../../../takeoff/conditions-filters'
import { EMPTY_HIDE_ISOLATE, type HideIsolateState } from '../../../../view/hide-isolate'
import { NO_PICK_LOCKS, type PickLocks } from '../../../../view/pick-locks'
import type { usePdfWorkspace } from '../../../../workspace/use-pdf-workspace'
import type { PdfAppProps } from '../../../pdf-app-support/props'
import type { DialogRequestSetter, DialogRequests } from '../../../dialog-requests'
import type { TakeoffImportRequest } from '../../../takeoff-import-dialog'
import type { SheetStores } from '../../../use-sheet-stores'
import type { TabCell } from '../../tabs'
import type { PdfAppRuntime } from '../../core'
import type { FeatureInstance } from '../../../../../runtime/feature'
import { definePdfAppFeature } from '../feature'
import { createTabsFileCommands, type TabsFileCommands } from './file-commands'
import {
  type TabRecordSurface,
  type TabSetSurface,
  tabRecordSurface,
  tabSetSurface,
} from './tab-maps'

/** How long after a project shows its tabs from outside it are put aside (a project being made). */
export const PROJECT_ASIDE_DELAY_MS = 300

/** A mutable holder, as React's `useRef` gives (one per PDF app mount). */
export interface Holder<T> {
  current: T
}

export type Toast = typeof toast
export type PdfWorkspaceOperations = ReturnType<typeof usePdfWorkspace>['operations']
export type Confirm = ReturnType<typeof useConfirm>[0]

/**
 * What the feature reads but does not own, at call time. The root passes it with getters for the
 * names it declares after the feature's hook (`get session() { return session }`).
 */
export interface TabsDocumentsDeps {
  readonly session: PdfSession | null
  readonly operations: PdfWorkspaceOperations
  readonly platform: Pick<Platform, 'files' | 'library' | 'documentFiles'>
  readonly activeId: string | null
  readonly confirm: Confirm
  readonly headerRef: { readonly current: HTMLElement | null }
  readonly noTemplateOnce: boolean
  readonly setNoTemplateOnce: (value: boolean) => void
  readonly setExportOpen: DialogRequestSetter<DialogRequests['exportOpen']>
  readonly setNewOpen: DialogRequestSetter<DialogRequests['newOpen']>
  readonly setImagePages: DialogRequestSetter<DialogRequests['imagePages']>
  readonly setTemplateSave: DialogRequestSetter<DialogRequests['templateSave']>
  readonly setApplyTemplate: DialogRequestSetter<DialogRequests['applyTemplate']>
  readonly openTakeoffImport: (request: TakeoffImportRequest) => void
  /** The active document's form link context (`latestFormLinkContext`), read at call time. */
  readonly formLinkContext: () => FormLinkContext
  readonly cloudDocument: CloudDocumentView | null
  readonly onOpenDesign: PdfAppProps['onOpenDesign']
  readonly onOpenEstimatorDocument: PdfAppProps['onOpenEstimatorDocument']
  readonly onSwitchToDesign: PdfAppProps['onSwitchToDesign']
  readonly onOpenDesignBackup: PdfAppProps['onOpenDesignBackup']
}

/** The sets of tab ids: View › Hide measurement values, Show links (by presentation). */
export interface TabViewSets {
  /** View › Hide measurement values, per tab. */
  readonly valuesHidden: TabSetSurface
  /** View › Show links, per tab and not saved. */
  readonly linksShown: TabSetSurface
  /** View › Show note popups off, per document for the session. */
  readonly notePopupsHidden: TabSetSurface
  /** The Inspector's Comments view, open per document for the session (PDF comments plan, C7). */
  readonly commentsOpen: TabSetSurface
}

/** The records by presentation id. */
export interface TabViewRecords {
  readonly takeoff: TabRecordSurface<TakeoffFilters>
  readonly category: TabRecordSurface<CategoryFilters>
  readonly zoneScope: TabRecordSurface<TakeoffPageScope>
  /** Hide/Isolate: one hidden set per tab, session only. */
  readonly hideIsolate: TabRecordSurface<HideIsolateState>
  /** The sidebar's locks (pick-locks.ts): one set per tab beside its hidden set, session only. */
  readonly pickLocks: TabRecordSurface<PickLocks>
  /** Reveal Hidden: a flag per tab beside its set, session only. */
  readonly reveal: TabRecordSurface<boolean>
}

/** A per-tab "by" map (Color by, Pattern by): a category set id per tab. */
export interface TabByMap {
  readonly cell: TabCell<string>
  readonly set: Setter<ReadonlyMap<string, string>>
}

export interface TabsDocumentsApi extends TabsFileCommands, FeatureInstance {
  /** Documents that could not be opened, with the reason shown in their tabs. */
  readonly failed: StoreCell<Readonly<Record<string, string>>>
  readonly setFailed: Setter<Readonly<Record<string, string>>>
  /** Each open document's reader, shared by its tabs. */
  readonly readers: StoreCell<Readonly<Record<string, PdfReaderHandle>>>
  readonly setReaders: Setter<Readonly<Record<string, PdfReaderHandle>>>
  /** The drawn file each reader was opened for (`fileKeyOf` of its document then). */
  readonly readerFileKeys: Holder<WeakMap<object, string>>
  /**
   * A duplicated Sheets tab's own id: minted and forked from the tab it copies before the copy
   * opens; null before the sheet stores are made.
   */
  copyDocumentOf(documentId: string, pageId: string | null): string | null
  /**
   * The whole-set queries over `document`, from its store while it is the store's view (a
   * document from before the last edit, or not open, is scanned on its own: the answers match it).
   */
  sheetQueryOf(document: PdfDocument): SheetQuery
  /** Opens a PDF of the library as a tab and makes it active. */
  showLibraryDocument(id: string): void
  /**
   * File › Open, the Recent lists: a PDF opens as a tab; a design (or an estimate, a cost book)
   * opens in its app once the PDFs are saved.
   */
  openRecent(kind: RecentKind, id: string): void | Promise<void> | undefined
  /** Leaves for the design app once the open PDFs are saved; stays when one could not be. */
  switchToDesign(): Promise<void>
  /** Leaves for the Estimator once the open PDFs are saved (`ES-1`). */
  leaveForEstimator(go: () => void): Promise<void>
  /** Tabs closed for a project or workspace left: the route does not follow their replacement. */
  readonly closedForLeave: Holder<Set<string>>
  /** The open PDF and board tabs as of the last render. */
  readonly openTabsRef: Holder<{ pdf: readonly string[]; board: readonly string[] }>
  /** The project the Set panel shows, with its members (set by the root from `appSet`). */
  readonly shownSetMembers: Holder<{ id: string; members: ReadonlySet<string> } | null>
  /** The tabs put aside while a project shows. */
  readonly asideTabs: Holder<{ pdf: string[]; board: string[] }>
  readonly sets: TabViewSets
  readonly records: TabViewRecords
  /** View › Color by (TK17): the category set each tab colors takeoff objects by; not saved. */
  readonly colorBy: TabByMap
  /** View › Pattern by: the category set each tab hatches takeoff objects by; not saved. */
  readonly patternBy: TabByMap
  /**
   * Markups created in a tab while a condition entry hides or dims them: shown anyway until the
   * page reloads. Read and updated while rendering (not a cell: no store write during render), as
   * the document they follow changes.
   */
  readonly newHiddenTabs: Holder<Map<string, ReadonlySet<string>>>
}

export interface TabsDocumentsPorts {
  readonly toast: Toast
}

/** Why the active PDF is view only (a cloud viewer's copy), or null. */
export function viewOnlyOf(
  session: PdfSession | null,
  sheetStores: SheetStores,
  activeId: string | null,
): string | null {
  return activeId && session
    ? (session.viewOnly(activeId) ?? sheetStores.storeFor(activeId)?.viewOnly?.() ?? null)
    : null
}

function byMap(runtime: PdfAppRuntime, name: string): TabByMap {
  const cell = runtime.tabs.cell<string>(name, '')
  return { cell, set: cellSetter(cell.map) }
}

export function createTabsDocumentsFeature(ports: TabsDocumentsPorts) {
  return definePdfAppFeature<TabsDocumentsDeps, TabsDocumentsApi>(
    'tabsDocuments',
    ({ runtime, deps }) => {
      const { store, tabs } = runtime
      const stores = (): SheetStores => {
        const sheetStores = runtime.refs.sheetStores
        if (!sheetStores) throw new Error('The sheet stores are read before they are made.')
        return sheetStores
      }
      const [failed, setFailed] = settableCell<Readonly<Record<string, string>>>(
        store,
        {},
        'tabsDocuments.failed',
      )
      const [readers, setReaders] = settableCell<Readonly<Record<string, PdfReaderHandle>>>(
        store,
        {},
        'tabsDocuments.readers',
      )
      const showLibraryDocument = (id: string) => {
        setFailed(({ [id]: _cleared, ...rest }) => rest)
        deps().operations.openDocument(id)
      }
      const leaveForEstimator = async (go: () => void) => {
        const { session } = deps()
        if (session && !(await session.flush())) {
          ports.toast.error(
            'A PDF could not be saved. Export it before switching to the Estimator.',
          )
          return
        }
        go()
      }
      const fileCommands = createTabsFileCommands({
        deps,
        toast: ports.toast,
        sheetStores: stores,
        readers: () => readers.get(),
        showLibraryDocument,
      })
      return {
        ...fileCommands,
        failed,
        setFailed,
        readers,
        setReaders,
        readerFileKeys: { current: new WeakMap() },
        copyDocumentOf(documentId, pageId) {
          const sheetStores = runtime.refs.sheetStores
          if (!sheetStores) return null
          const projectId = projectOfSheetsTab(documentId)
          if (!projectId || !sheetStores.projectTab(documentId)) return null
          const copyId = newProjectSheetsTabId(projectId)
          // The copy's page is in its scroll (a hidden sheet the source revealed for now, STB3).
          return sheetStores.projectTabs.fork(documentId, copyId, pageId ? [pageId] : undefined)
            ? copyId
            : null
        },
        sheetQueryOf(document) {
          const sheetStore = stores().storeFor(document.documentId)
          return sheetStore && sheetStore.viewOf() === document
            ? sheetStore.query
            : fileSheetQuery(document)
        },
        showLibraryDocument,
        openRecent(kind, id) {
          if (kind === 'pdf') return showLibraryDocument(id)
          const { onOpenEstimatorDocument } = deps()
          // An estimate or cost book opens in the Estimator once the PDFs are saved.
          if (kind === 'estimate' || kind === 'cost-book')
            return (
              onOpenEstimatorDocument && leaveForEstimator(() => onOpenEstimatorDocument(kind, id))
            )
          return (async () => {
            const { session, onOpenDesign } = deps()
            if (session && !(await session.flush())) {
              ports.toast.error('A PDF could not be saved. Download it before opening a design.')
              return
            }
            onOpenDesign?.(id)
          })()
        },
        async switchToDesign() {
          const { session, onSwitchToDesign } = deps()
          if (!onSwitchToDesign) return
          if (session && !(await session.flush())) {
            ports.toast.error('A PDF could not be saved. Export it before switching to Design.')
            return
          }
          onSwitchToDesign()
        },
        leaveForEstimator,
        closedForLeave: { current: new Set() },
        openTabsRef: { current: { pdf: [], board: [] } },
        shownSetMembers: { current: null },
        asideTabs: { current: { pdf: [], board: [] } },
        sets: {
          valuesHidden: tabSetSurface(tabs.cell('tabsDocuments.valuesHidden', false)),
          linksShown: tabSetSurface(tabs.cell('tabsDocuments.linksShown', false)),
          notePopupsHidden: tabSetSurface(tabs.cell('tabsDocuments.notePopupsHidden', false)),
          commentsOpen: tabSetSurface(tabs.cell('tabsDocuments.commentsOpen', false)),
        },
        records: {
          takeoff: tabRecordSurface(tabs.cell('tabsDocuments.takeoffFilters', NO_TAKEOFF_FILTERS)),
          category: tabRecordSurface(
            tabs.cell('tabsDocuments.categoryFilters', NO_CATEGORY_FILTERS),
          ),
          zoneScope: tabRecordSurface(
            tabs.cell<TakeoffPageScope>('tabsDocuments.zoneScope', 'all'),
          ),
          hideIsolate: tabRecordSurface(tabs.cell('tabsDocuments.hideIsolate', EMPTY_HIDE_ISOLATE)),
          pickLocks: tabRecordSurface(tabs.cell('tabsDocuments.pickLocks', NO_PICK_LOCKS)),
          reveal: tabRecordSurface(tabs.cell('tabsDocuments.reveal', false)),
        },
        colorBy: byMap(runtime, 'tabsDocuments.colorBy'),
        patternBy: byMap(runtime, 'tabsDocuments.patternBy'),
        newHiddenTabs: { current: new Map() },
      }
    },
  )
}

/** The workspace a tab id names (a project's Sheets tab: its project's). */
export const tabResolver =
  <W>(of: (id: string) => W | null) =>
  (id: string): W | null =>
    of(projectOfSheetsTab(id) ?? id)
