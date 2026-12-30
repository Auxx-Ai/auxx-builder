/**
 * How the project's books name the families of an open PDF or Sheets tab: read through the
 * workbook's port, so the Conditions panel and the condition dialog label a family as the workbook
 * does. Read again when the links in the tree change, and not at all with none: a PDF outside a
 * template asks no book, and a family reads as saved until the book answers.
 */
import { useEffect, useMemo, useState } from 'react'
import { takeoffPorts } from '../../takeoff/contract/ports'
import { type FamilyNames, familyNamesOf, NO_FAMILY_NAMES } from '../../takeoff/family-label'
import { isWorkbookPorts } from '../../takeoff/workbook-ports'
import { openProjectOf } from '../agent/open-pdfs'
import type { PdfDocument } from '../model/document'
import { useProjectTakeoffInfo } from '../project/takeoff-sync'

export function useFamilyNames(document: Pick<PdfDocument, 'documentId' | 'records'>): FamilyNames {
  const info = useProjectTakeoffInfo(document.documentId)
  const projectId = info?.projectId ?? openProjectOf(document.documentId)
  const folders = document.records.takeoffFolders
  const links = useMemo(
    () =>
      folders
        .flatMap(({ templateLink: link }) => (link ? [`${link.bookId}/${link.templateId}`] : []))
        .join(),
    [folders],
  )
  const key = projectId && links ? `${projectId}:${links}` : ''
  const [held, setHeld] = useState<{ key: string; names: FamilyNames } | null>(null)
  useEffect(() => {
    if (!key || !projectId) return
    let current = true
    void takeoffPorts().then(async (ports) => {
      if (!isWorkbookPorts(ports)) return
      const templates = await ports.reader.workbook?.templates(projectId).catch(() => [])
      if (current && templates) setHeld({ key, names: familyNamesOf(templates) })
    })
    return () => {
      current = false
    }
  }, [key, projectId])
  return held?.key === key ? held.names : NO_FAMILY_NAMES
}
