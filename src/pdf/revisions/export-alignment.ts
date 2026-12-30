/**
 * The project export's alignment hook (`ProjectExportAlignment`, `project-export.ts`; `PS-12`
 * with `PS-9`): records lying on an earlier revision of a sheet are mapped onto the revision being
 * exported through the register's revision chain (`revisionChain`, `chain.ts`), as the project view
 * maps them (`map-records.ts`). Pure.
 *
 * - `mapped`: every markup, group and calibration mapped onto `toPageId`.
 * - `current`: the records as they are (already on the revision).
 * - `stays` (an alignment failed or is not made yet) and `unknown` (not a revision of the sheet):
 *   null, so the export leaves them out and counts them.
 */
import type { ProjectDocument } from '../../persistence/project-document'
import type { ProjectExportAlignment } from '../project/project-export'
import { revisionChain } from './chain'
import { mappedCalibration, mappedGroup, mappedMarkup } from './map-records'

/** The export alignment over `project`'s register (see the file comment). */
export function projectExportAlignment(project: ProjectDocument): ProjectExportAlignment {
  return ({ sheetId, fromPageId, toPageId, markups, groups, calibrations }) => {
    const sheet = project.sheets?.find((each) => each.id === sheetId)
    if (!sheet) return null
    // The chain ends at the revision exported (the current one, unless asked otherwise).
    const to = sheet.revisions.findIndex((revision) => revision.pageId === toPageId)
    if (to < 0) return null
    const chain = revisionChain({ revisions: sheet.revisions.slice(0, to + 1) }, fromPageId)
    switch (chain.kind) {
      case 'current':
        return { markups, groups, calibrations }
      case 'mapped':
        return {
          markups: markups.map((markup) => mappedMarkup(markup, chain.transform, toPageId)),
          groups: groups.map((group) => mappedGroup(group, chain.transform, toPageId)),
          calibrations: calibrations.map((calibration) =>
            mappedCalibration(calibration, chain.transform, toPageId),
          ),
        }
      default:
        return null
    }
  }
}
