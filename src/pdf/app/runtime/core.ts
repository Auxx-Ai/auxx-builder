/**
 * The PDF app runtime: one per mounted `PdfApp`, plain TypeScript, no React. It is the editor's
 * runtime core (`src/runtime/core/`: store, command port, event log, registries, feedback and
 * panels) with the PDF app's types, plus:
 * - `tabs`: the active tab and `tabs.cell(name, initial)`, a value per presentation id (`tabs.ts`);
 * - `refs`: the PDF session and the sheet stores, which already live outside React. The runtime
 *   holds references to them (the root sets them as it gets them); it never copies them into cells.
 *
 * The extra slices are added to the core's runtime object itself, so `attach()` exposes the whole
 * PDF runtime on `window.pdfApp` (development), `useRuntimeFeature` takes it, and the results board
 * (`pdfResultsOf`) is keyed by it.
 */
import {
  createEditorRuntime,
  type EditorRuntime,
  type EditorRuntimeOptions,
  type EditorRuntimeTypes,
} from '../../../runtime/core/runtime'
import type { PdfSession } from '../../session/pdf-session'
import type { SheetStores } from '../use-sheet-stores'
import { createTabs, type TabsSlice } from './tabs'

/**
 * The PDF app's command map, augmented by each feature in its own folder:
 * `declare module '../../core' { interface PdfAppCommands { goToPage: (page: number) => void } }`.
 */
// biome-ignore lint/suspicious/noEmptyInterface: augmented by each feature
export interface PdfAppCommands {}

/** The PDF app's open surface (a dialog or page), by id; null when none is. */
export type PdfAppSurface = string

/**
 * Where the PDF app's handler gates apply (`registries/pdf-registries.ts`): the action handlers
 * (toolbar, menus, ribbon), the resolved actions (disabled state and navigation), the key
 * callback, the runtime's command branches, and `startTool`.
 */
export type PdfAppGateSurface = 'handler' | 'action' | 'key' | 'command' | 'start-tool'

export interface PdfAppRuntimeTypes extends EditorRuntimeTypes {
  commands: PdfAppCommands
  surface: PdfAppSurface
  constraintNotice: unknown
  candidate: unknown
  gateSurface: PdfAppGateSurface
}

/** References to the PDF app's stores that live outside React; null until the root sets them. */
export interface PdfAppRefs {
  session: PdfSession | null
  sheetStores: SheetStores | null
}

export interface PdfAppRuntime extends EditorRuntime<PdfAppRuntimeTypes> {
  readonly tabs: TabsSlice
  readonly refs: PdfAppRefs
}

/** The global the PDF app runtime is exposed on in development. */
export const PDF_APP_RUNTIME_GLOBAL = 'pdfApp'

export type PdfAppRuntimeOptions = Omit<EditorRuntimeOptions, 'globalName'>

export function createPdfAppRuntime(options: PdfAppRuntimeOptions = {}): PdfAppRuntime {
  const runtime = createEditorRuntime<PdfAppRuntimeTypes>({
    ...options,
    globalName: PDF_APP_RUNTIME_GLOBAL,
  })
  const refs: PdfAppRefs = { session: null, sheetStores: null }
  return Object.assign(runtime, { tabs: createTabs(runtime.store), refs })
}
