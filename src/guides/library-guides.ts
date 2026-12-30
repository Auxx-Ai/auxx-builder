/**
 * The guides a takeoff or the app can read, merged: each company guide over the starter it follows,
 * and outside a resolved project's list the starter of every discipline no company guide covers.
 * Pure; the library's `readGuides()` gives the company guides.
 */
import type { GuideDocument } from './document'
import { type MergedGuide, type MergedGuideEntry, mergedEntry } from './merge'
import type { TakeoffGuideState } from './project-state'
import { takeoffGuides } from './source'

/**
 * Every merged guide a takeoff with `state` reads (`takeoffGuides`): a resolved project's listed
 * guides only; otherwise the company guide that applies for each discipline (the default, else the
 * newest), then the starters of the disciplines left; with `state`, its project layers merged in.
 */
export function mergedLibraryGuides(
  companies: readonly GuideDocument[],
  state?: TakeoffGuideState,
): MergedGuide[] {
  return takeoffGuides({ company: companies, ...(state && { state }) })
}

/** The merged entries of `ids` across `guides` (the first guide that has each; switched off kept). */
export function entriesAcross(
  guides: readonly MergedGuide[],
  ids: readonly string[],
): { guide: MergedGuide; merged: MergedGuideEntry }[] {
  const found: { guide: MergedGuide; merged: MergedGuideEntry }[] = []
  for (const id of ids)
    for (const guide of guides) {
      const merged = mergedEntry(guide, id)
      if (merged) {
        found.push({ guide, merged })
        break
      }
    }
  return found
}
