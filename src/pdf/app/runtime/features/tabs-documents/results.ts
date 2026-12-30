/**
 * The `tabsDocuments` feature's results on the PDF app's results board (`../../results.ts`).
 *
 * Each slot is published by the root (`pdf-app.tsx`) right after the hook it is named after. A
 * `read` of a slot during render before its publisher ran in that render gives the previous
 * render's value; read such a slot only at event time.
 */
import type {
  useActiveTab,
  useActiveTabStatus,
  useDocumentLifecycle,
  useSheetStoresCore,
  useTabLifecycle,
  useTabsDocuments,
  useTabViewMaps,
} from './use-tabs-documents'

declare module '../../results' {
  interface PdfAppFeatureResults {
    /** Published by the root after `useTabsDocuments` (the feature's API). */
    tabsDocuments: ReturnType<typeof useTabsDocuments>
    /** Published by the root after `useSheetStoresCore` (`sheetStores`, `failed`, `readers`). */
    sheetStoresCore: ReturnType<typeof useSheetStoresCore>
    /** Published by the root after `useTabViewMaps`. */
    tabViewMaps: ReturnType<typeof useTabViewMaps>
    /** Published by the root after `useActiveTab` (`activeId`, `activePresentationId`). */
    activeTab: ReturnType<typeof useActiveTab>
    /** Published by the root after `useActiveTabStatus` (`activeDocument`, `editRefusal`, …). */
    activeTabStatus: ReturnType<typeof useActiveTabStatus>
    /** Published by the root after `useDocumentLifecycle`. */
    documentLifecycle: ReturnType<typeof useDocumentLifecycle>
    /** Published by the root after `useTabLifecycle`. */
    tabLifecycle: ReturnType<typeof useTabLifecycle>
  }
}
