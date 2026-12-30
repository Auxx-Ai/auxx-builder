/**
 * What the Guide tile's Categories read of the open PDF (`GuideCategoriesField`), built when it
 * reads them: only an entry being edited does, so a render of the app, or of the tile, costs
 * nothing here. The source belongs to one document, which never changes, so what it has read stays
 * right; a new document comes with a new source.
 */
import { categorySetsOf, categoryValuesOf } from '../takeoff/categories'
import type { PdfDocument } from '../model/document'
import type { GuideCategoriesSource, GuideCategorySetSource } from './guide-categories-field'

export function guideCategoriesOf(
  document: PdfDocument,
  create: GuideCategoriesSource['create'],
): GuideCategoriesSource {
  let sets: readonly GuideCategorySetSource[] | null = null
  return {
    get sets() {
      sets ??= categorySetsOf(document).map((set) => ({
        id: set.id,
        name: set.name,
        values: categoryValuesOf(document, set.id),
      }))
      return sets
    },
    create,
  }
}
