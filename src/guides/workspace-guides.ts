/**
 * A workspace's guides as Settings › Takeoff guides lists them and as a new project starts from
 * them. Pure: the library's guides come in with the workspace each belongs to (`orgId`: the
 * organization of its cloud document, null for a guide on this device only), and every function
 * returns new values.
 */
import { type GuideDocument, guideAssetIds } from './document'
import { guideDisciplineLabel } from './model'
import type { TakeoffGuideState } from './project-state'

/** A library guide and the workspace it belongs to (null: on this device, in no organization). */
export interface PlacedGuide {
  guide: GuideDocument
  orgId: string | null
}

/** Settings' order: by discipline (its label), then by name, then newest first. */
export function sortedGuides<T extends { guide: GuideDocument }>(rows: readonly T[]): T[] {
  return [...rows].sort(
    (a, b) =>
      guideDisciplineLabel(a.guide.discipline).localeCompare(
        guideDisciplineLabel(b.guide.discipline),
      ) ||
      a.guide.name.localeCompare(b.guide.name) ||
      (b.guide.modifiedAt ?? '').localeCompare(a.guide.modifiedAt ?? ''),
  )
}

/**
 * PG8: the guide state a new project starts with, its list made of the default guide of each
 * discipline. With `orgId` a string, only that workspace's defaults count (a team project never
 * takes another workspace's guides). With `orgId` null (a project on this device, in Personal) a
 * default on this device comes first, else another default of the discipline, the newest. A
 * library with no default gives an empty list: the project is resolved and reads no guide (PG12).
 */
export function newProjectGuideState(
  guides: readonly PlacedGuide[],
  orgId: string | null = null,
  now = new Date(),
): TakeoffGuideState {
  const chosen = new Map<string, PlacedGuide>()
  for (const placed of guides) {
    if (!placed.guide.default) continue
    if (orgId !== null && placed.orgId !== orgId) continue
    const held = chosen.get(placed.guide.discipline)
    if (!held || better(placed, held)) chosen.set(placed.guide.discipline, placed)
  }
  return {
    used: sortedGuides([...chosen.values()]).map(({ guide }) => ({
      guideId: guide.documentId,
      discipline: guide.discipline,
      addedAt: now.toISOString(),
    })),
  }
}
const better = (a: PlacedGuide, b: PlacedGuide): boolean =>
  (a.orgId === null) !== (b.orgId === null)
    ? a.orgId === null
    : (a.guide.modifiedAt ?? '') > (b.guide.modifiedAt ?? '')

/** `name` with " copy" (then " copy 2", " copy 3", …) until no name of `taken` has it. */
export function copyName(name: string, taken: readonly string[]): string {
  const names = new Set(taken)
  let candidate = `${name} copy`
  for (let n = 2; names.has(candidate); n++) candidate = `${name} copy ${n}`
  return candidate
}

/**
 * Duplicate (PG7): a new guide with `guide`'s entries and starter under a new id, version 1, never
 * the default (one per discipline) and without the open suggestions (they were made on the other).
 */
export function duplicateGuideDocument(
  guide: GuideDocument,
  name: string,
  now = new Date(),
): GuideDocument {
  const added = structuredClone(guide.added)
  const overrides = structuredClone(guide.overrides)
  const assetIds = guideAssetIds({ added, overrides })
  return {
    documentId: crypto.randomUUID(),
    name: name.trim(),
    kind: 'guide',
    guideSchemaVersion: guide.guideSchemaVersion,
    revisionId: crypto.randomUUID(),
    parentRevisionId: null,
    modifiedAt: now.toISOString(),
    discipline: guide.discipline,
    version: 1,
    ...(guide.starter && { starter: { ...guide.starter } }),
    added,
    overrides,
    ...(assetIds.length && { assetIds }),
  }
}
