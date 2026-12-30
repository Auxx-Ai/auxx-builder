/**
 * Edits of a company guide as one saved revision (the PDF app's Guide tile): the layer below a
 * company guide, and an entry's fields set in the company guide of a merged guide's discipline,
 * made over the starter when the discipline has no company guide yet. Pure; the caller saves the
 * revision with the library's `saveGuide` and the base it returns.
 */
import { createGuideDocument, type GuideDocument, reviseGuideDocument } from './document'
import { setEntryFields } from './layer-edit'
import { type MergedGuide, mergeGuide } from './merge'
import type { GuideEntryPatch } from './model'
import { type StarterGuide, starterGuide } from './starters'

/** The starter a company guide follows, when this build ships it. */
export const companyStarter = (guide: GuideDocument): StarterGuide | undefined =>
  guide.starter ? starterGuide(guide.starter.id) : undefined

/** The merged guide below the company layer: its starter, or nothing. */
export function companyLowerGuide(guide: GuideDocument): MergedGuide {
  const starter = companyStarter(guide)
  return starter
    ? mergeGuide({ starter })
    : { discipline: guide.discipline, name: guide.name, project: false, entries: [], orphans: [] }
}

/** `guide` with entry `id`'s fields set in its layer (edited in place on a copy). */
function withEntryFields(guide: GuideDocument, id: string, patch: GuideEntryPatch): void {
  const next = setEntryFields(guide, companyLowerGuide(guide), id, patch)
  guide.added = next.added
  guide.overrides = next.overrides
}

/**
 * Entry `id`'s fields set in `company`, the company guide `merged` was made from, as one new
 * revision, with the revision it replaces as `base`. Without `company` (the discipline shows its
 * starter alone) a new company guide over that starter holds the change, `base` null. Throws for
 * an entry neither the company guide nor its starter has (a project note).
 */
export function editCompanyGuideEntry(
  merged: MergedGuide,
  company: GuideDocument | undefined,
  id: string,
  patch: GuideEntryPatch,
  now = new Date(),
): { document: GuideDocument; base: string | null } {
  if (company)
    return {
      document: reviseGuideDocument(company, (draft) => withEntryFields(draft, id, patch), now),
      base: company.revisionId,
    }
  const document = createGuideDocument({
    name: merged.name,
    discipline: merged.discipline,
    ...(merged.starter && { starter: { ...merged.starter } }),
    now,
  })
  withEntryFields(document, id, patch)
  return { document, base: null }
}
