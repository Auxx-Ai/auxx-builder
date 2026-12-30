/**
 * What a takeoff's checklist sends to the estimate (Assumed → a scope note of kind assumption
 * offered as a qualification, ES-4; Excluded → a scope note of kind exclusion). Pure; shared by the
 * PDF app's checklist (`src/pdf/checklist`) and the Estimator's Scope section, which may not import
 * each other.
 */
import type { MergedGuide } from './merge'
import { mergedEntry } from './merge'
import type { TakeoffGuideState } from './project-state'
import { qualificationText } from './select'

/** A scope note the checklist offers the estimate. */
export interface ChecklistScopeNote {
  itemId: string
  /** `qualification` for an Assumed item (its qualification text), `exclusion` for an Excluded one. */
  kind: 'qualification' | 'exclusion'
  text: string
}

/**
 * The scope notes `state`'s checklist offers: per Assumed assumption its qualification text (the
 * variant for the Set's `memberDisciplines`; the entry's title and the note when it has none), per
 * Excluded item its title and note. Items whose entry is gone or switched off are left out.
 */
export function checklistScopeNotes(
  state: TakeoffGuideState | undefined,
  guides: readonly MergedGuide[],
  memberDisciplines: readonly string[] = [],
): ChecklistScopeNote[] {
  const notes: ChecklistScopeNote[] = []
  for (const item of state?.checklist?.items ?? []) {
    if (item.status !== 'assumed' && item.status !== 'excluded') continue
    const guide = guides.find((candidate) => candidate.discipline === item.discipline)
    const merged = guide ? mergedEntry(guide, item.entryId) : undefined
    if (!merged || merged.off) continue
    const entry = merged.entry
    const titled = [entry.title, item.note].filter(Boolean).join(': ')
    if (item.status === 'excluded') notes.push({ itemId: item.id, kind: 'exclusion', text: titled })
    else {
      const text = qualificationText(entry.qualification, memberDisciplines)?.trim()
      notes.push({ itemId: item.id, kind: 'qualification', text: text || titled })
    }
  }
  return notes
}
