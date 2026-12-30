/**
 * Where Project › Levels and grids' Go to and a value's source lead, in any app: a sheet file to
 * its project's Sheets tab at the sheet, framed on the place (`openProjectSheets`, SG6); a PDF
 * member through the shell to its route at the page (`requestProjectOpen`), which has no framing to
 * ask for. Plain.
 */
import type { ProjectDocument } from '../persistence/project-document'
import { isSheetFileDocumentId } from '../persistence/sheet-file-ref'
import { type ProjectOpenRequest, requestProjectOpen } from '../shell/project-open-request'
import { openProjectSheets, type ProjectSheetsTarget } from '../shell/project-sheets-route'
import type { LevelReviewBox, LevelReviewEvidence, LevelReviewView } from './level-review-port'
import { sheetFileTargetIn } from './sheet-file-target'

/** A place on a page of the project's drawings. */
export interface LevelPlace {
  documentId: string
  pageId: string
  /** Page mm; null: the page as it opens. */
  region: LevelReviewBox | null
}

export const placeOfView = (view: LevelReviewView): LevelPlace => ({
  documentId: view.documentId,
  pageId: view.pageId,
  region: view.boxMm,
})

/** Paper mm around a reading: a tag's own box would fill the screen with one word. */
const READING_MARGIN_MM = 60

export const placeOfEvidence = (evidence: LevelReviewEvidence): LevelPlace => ({
  documentId: evidence.documentId,
  pageId: evidence.pageId,
  region: {
    minX: evidence.boxMm.minX - READING_MARGIN_MM,
    minY: evidence.boxMm.minY - READING_MARGIN_MM,
    maxX: evidence.boxMm.maxX + READING_MARGIN_MM,
    maxY: evidence.boxMm.maxY + READING_MARGIN_MM,
  },
})

/** What opening `place` asks for: the project's Sheets tab, or the PDF's route. */
export function levelPlaceTarget(
  project: Pick<ProjectDocument, 'documentId' | 'sheets'>,
  place: LevelPlace,
): { sheets: ProjectSheetsTarget } | { member: ProjectOpenRequest } {
  const projectId = project.documentId
  if (!isSheetFileDocumentId(place.documentId))
    return {
      member: { kind: 'pdf', id: place.documentId, setId: projectId, pageId: place.pageId },
    }
  const target = sheetFileTargetIn(projectId, project.sheets, place) ?? { projectId }
  return {
    sheets: { ...target, ...(place.region && { frame: { region: { ...place.region } } }) },
  }
}

/** Opens `place`; false when it cannot be opened here. */
export function openLevelPlace(
  project: Pick<ProjectDocument, 'documentId' | 'sheets'>,
  place: LevelPlace,
): boolean {
  const target = levelPlaceTarget(project, place)
  return 'sheets' in target ? openProjectSheets(target.sheets) : requestProjectOpen(target.member)
}

/** How many readings an elevation's tooltip lists. */
const READINGS_SHOWN = 3

/**
 * The readings behind `discipline`'s elevation `elevationMm` (LR8), the nearest first: a level's
 * elevation is one value of several readings. Those of no discipline count for any.
 */
export function evidenceOfElevation(
  evidence: readonly LevelReviewEvidence[],
  discipline: string,
  elevationMm: number,
): LevelReviewEvidence[] {
  return evidence
    .filter((each) => each.discipline === discipline || each.discipline === null)
    .sort((a, b) => Math.abs(a.elevationMm - elevationMm) - Math.abs(b.elevationMm - elevationMm))
    .slice(0, READINGS_SHOWN)
}

const READER_NAMES: Readonly<Record<LevelReviewEvidence['reader'], string>> = {
  'level-table': 'Level table',
  'level-tag': 'Level tag',
  'slab-tag': 'Slab tag',
}

/** A reading in a tooltip's words: "S-103: T.O. SLAB 112'-0"". */
export function evidenceText(evidence: LevelReviewEvidence): string {
  const sheet = evidence.sheetNumber ?? 'A sheet'
  return `${sheet}: ${evidence.text.trim() || READER_NAMES[evidence.reader]}`
}
