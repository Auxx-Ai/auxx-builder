/**
 * `sheetStoreFor`: the one place that chooses the store for a feature's context, so no feature
 * branches on the mode: the file store for one open PDF, the project store for a project's sheets.
 */
import { createFileSheetStore, type FileSheetStoreInput } from './file-store'
import { createProjectSheetStore, type ProjectSheetStore } from './project-store'
import type { ProjectSheetStoreInput } from './project-types'
import type { SheetStore } from './types'

/**
 * Where a feature runs: one open PDF, or a project's sheets. A project passes the project document,
 * its sheet storage, the setup source, the sheet file resolver, the page sizes and the autosave hook
 * (`ProjectSheetStoreInput`).
 */
export type SheetStoreContext =
  | ({ kind: 'file' } & FileSheetStoreInput)
  | ({ kind: 'project' } & ProjectSheetStoreInput)

/** The sheet store for `context`. */
export function sheetStoreFor(
  context: { kind: 'project' } & ProjectSheetStoreInput,
): ProjectSheetStore
export function sheetStoreFor(context: SheetStoreContext): SheetStore
export function sheetStoreFor(context: SheetStoreContext): SheetStore {
  switch (context.kind) {
    case 'file':
      return createFileSheetStore(context)
    case 'project':
      return createProjectSheetStore(context)
  }
}
