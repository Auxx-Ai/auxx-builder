/**
 * Add takeoff categories… of the Drawing index: its plan and Apply, out of `pdf-app.tsx`.
 */
import {
  areaZonesMutation,
  planTakeoffCategories,
  type TakeoffCategoriesInput,
  type TakeoffCategoriesPlan,
  type TakeoffCategoriesReport,
  takeoffCategoriesMutation,
  takeoffCategoriesText,
} from '../../commands/view-categories'
import { VIEW_TAG_SET_NAMES } from '../../model/zone'
import { runViewOf } from '../../store/run-loading'
import { appMarkupAuthor, resolveMarkupAuthor } from '../../tools/common'
import type { SheetStores } from '../use-sheet-stores'

export interface TakeoffCategoriesDeps {
  sheetStores: Pick<SheetStores, 'queryOf' | 'storeFor' | 'viewOf'>
  runFor: SheetStores['runFor']
}

export function createTakeoffCategoriesCommands(deps: TakeoffCategoriesDeps) {
  const { sheetStores, runFor } = deps
  /**
   * A value of a field held on a sheet the view does not hold: the whole set's answer, so Remove
   * unused never takes a choice an unloaded sheet still uses.
   */
  const takeoffChoiceHeld = (documentId: string) => {
    const query = sheetStores.queryOf(documentId)
    return (fieldId: string, name: string) => {
      const usage = query?.usage({ kind: 'categoryValue', setId: fieldId, name })
      return !!usage && (usage.markupIds.length > 0 || !!usage.conditionIds?.length)
    }
  }
  /**
   * What Add takeoff categories… would do, changing nothing: on the view `run` edits, with the
   * sheets its zones land on loaded first, so its overlaps and Apply's agree.
   */
  const planTakeoffCategoriesFor = async (
    documentId: string,
    input: TakeoffCategoriesInput,
  ): Promise<TakeoffCategoriesPlan> => {
    const store = sheetStores.storeFor(documentId)
    if (!store) throw new Error('Open the PDF first.')
    if (input.areas.length) {
      const reach = store.unloadedReach(areaZonesMutation(input.areasSetName, input.areas))
      if (reach.length) await store.ensureLoaded(reach)
    }
    return planTakeoffCategories(runViewOf(store), input, {
      isChoiceHeld: takeoffChoiceHeld(documentId),
    })
  }
  /** Add takeoff categories…: the Drawing index's plan as one step. */
  const applyTakeoffCategories = async (
    documentId: string,
    input: TakeoffCategoriesInput,
  ): Promise<{ message: string; error?: true }> => {
    if (!sheetStores.viewOf(documentId)) return { message: 'Open the PDF first.', error: true }
    const author = await resolveMarkupAuthor(appMarkupAuthor())
    let report: TakeoffCategoriesReport | null = null
    const refusal = runFor(documentId)(
      takeoffCategoriesMutation(input, {
        author,
        isChoiceHeld: takeoffChoiceHeld(documentId),
        onDone: (done) => (report = done),
      }),
    )
    if (refusal) return { message: refusal, error: true }
    return {
      // No report yet: the run is loading sheets it writes on, and then applies (`runFor`).
      message: report
        ? takeoffCategoriesText(report, VIEW_TAG_SET_NAMES)
        : 'Adding the takeoff categories…',
    }
  }
  return { takeoffChoiceHeld, planTakeoffCategoriesFor, applyTakeoffCategories }
}
