/**
 * Auto-setup's page labels ("Links and page labels" → Page labels): the sheet number the drawing
 * index read on a page (high or medium confidence) as the page's label.
 *
 * - A page still labelled by its number from 1: an **add** row.
 * - A page Auto-setup labelled before (the `autoSetup` mark) that now reads otherwise: **update**.
 * - A page labelled by hand or by the file's page labels: an unticked **replace** row.
 * - Two or more pages reading the same number (a revision and its slip sheet): **choose** rows, the
 *   number or the number with the page's position.
 * - No sheet number, or one read with low confidence: skipped, the page keeps its label.
 *
 * Applies through the Page labels dialog's mutation (`setPageLabelsMutation`: trimmed, no two pages
 * alike), then marks the pages it wrote.
 */
import { setPageLabelsMutation } from '../../commands/rename'
import { autoSetupMark, hasAutoSetupMark } from '../../model/auto-setup-mark'
import type { PdfPage } from '../../model/document'
import { type AutoSetupRowDraft, defineAutoSetupStep } from '../step'

export interface LabelRowPayload {
  /** The label to write; a choose row writes its choice instead. */
  label: string
}

type Row = AutoSetupRowDraft<LabelRowPayload>

const fold = (text: string) => text.trim().toLowerCase()

/** Whether `page` still has the label a PDF without page labels gives it: its number from 1. */
const hasDefaultLabel = (page: PdfPage, pageNumber: number) =>
  page.label === String(pageNumber) || page.label === String(page.sourceIndex + 1)

export const labelsStep = defineAutoSetupStep<undefined, LabelRowPayload>({
  kind: 'labels',
  // Page labels change pages: left out where the store cannot (a project's sheets, SG3).
  writes: ['pages'],
  name: 'Page labels',
  summary: (count) => (count === 1 ? '1 label' : `${count} labels`),
  review: 'page-labels',
  rows: ({ document, index }) => {
    const pages = new Map(document.pages.map((page) => [page.id, page]))
    const read: { page: PdfPage; pageNumber: number; number: string }[] = []
    const rows: Row[] = []
    for (const sheet of index.sheets ?? []) {
      const page = pages.get(sheet.pageId)
      if (!page) continue
      const number = sheet.sheetNumber?.trim()
      if (!number || (sheet.confidence !== 'high' && sheet.confidence !== 'medium')) {
        rows.push({
          key: page.id,
          kind: 'skipped',
          pageId: page.id,
          current: page.label,
          suggestion: null,
          note: number ? 'Sheet number unclear' : 'No sheet number',
          payload: { label: page.label },
        })
        continue
      }
      read.push({ page, pageNumber: sheet.pageNumber, number })
    }

    const byNumber = new Map<string, typeof read>()
    for (const item of read) {
      const group = byNumber.get(fold(item.number)) ?? []
      group.push(item)
      byNumber.set(fold(item.number), group)
    }
    // The labels after Apply of every unique number, the rest as they are: an add that would
    // repeat another page's label starts unticked rather than refusing Apply whole.
    const after = new Map(document.pages.map((page) => [page.id, fold(page.label)]))
    for (const [folded, group] of byNumber)
      if (group.length === 1) after.set(group[0].page.id, folded)

    for (const [folded, group] of byNumber) {
      if (group.length > 1) {
        for (const { page, pageNumber, number } of group) {
          const choices = [number, `${number} (${pageNumber})`]
          rows.push({
            key: page.id,
            kind: 'choose',
            pageId: page.id,
            current: page.label,
            suggestion: number,
            note: `${group.length} pages read ${number}`,
            choices: choices.map((text) => ({ id: text, text })),
            payload: { label: number },
          })
        }
        continue
      }
      const { page, pageNumber, number } = group[0]
      if (page.label === number) continue
      const kind = hasAutoSetupMark(page, 'labels')
        ? 'update'
        : hasDefaultLabel(page, pageNumber)
          ? 'add'
          : 'replace'
      const clash = document.pages.find(
        (other) => other.id !== page.id && after.get(other.id) === folded,
      )
      rows.push({
        key: page.id,
        kind,
        pageId: page.id,
        current: page.label,
        suggestion: number,
        ...(clash ? { ticked: false, note: `Another page is labeled ${clash.label}` } : {}),
        payload: { label: number },
      })
    }
    return rows
  },
  mutation: (rows) => {
    const changes = rows.map((row) => ({
      pageId: row.pageId ?? '',
      label: row.choice ?? row.payload.label,
    }))
    const relabel = setPageLabelsMutation(changes)
    return (candidate, base) => {
      relabel(candidate, base)
      for (const row of rows) {
        const page = candidate.pages.find((item) => item.id === row.pageId)
        if (page) page.autoSetup = autoSetupMark('labels', row.key)
      }
    }
  },
})
