/**
 * What the app adds to the sidebar's Categories section: the sticky values of the active document
 * as React state, and whether the running tool's bar has the Categories chip (so a value clicked in
 * the section reaches the run in progress too).
 */
import { useMemo, useSyncExternalStore } from 'react'
import type { AppStatusField, ToolStatusRow } from '../../shell/ui/tool-status-bar'
import type { PdfDocument } from '../model/document'
import {
  stickyCategories,
  stickyCategoriesVersion,
  subscribeStickyCategories,
} from '../tools/measure/chain/measure-tool-common'

const NONE: Readonly<Record<string, string>> = Object.freeze({})

/** The sticky values of `document` by set id (TK16), rendered again when they change. */
export function useStickyCategories(
  document: PdfDocument | null | undefined,
): Readonly<Record<string, string>> {
  const version = useSyncExternalStore(
    subscribeStickyCategories,
    stickyCategoriesVersion,
    stickyCategoriesVersion,
  )
  return useMemo(() => (document ? stickyCategories(document) : NONE), [document, version])
}

type AnyField = { kind: string; field?: string; fields?: readonly AnyField[] }

/** Whether a tool's bar has a field named `field` (inside groups too). */
export function statusRowHasField(
  row: ToolStatusRow<AppStatusField> | null | undefined,
  field: string,
): boolean {
  const find = (fields: readonly AnyField[]): boolean =>
    fields.some(
      (entry) => entry.field === field || (!!entry.fields && find(entry.fields as AnyField[])),
    )
  return row?.row ? find(row.row.fields as readonly AnyField[]) : false
}
