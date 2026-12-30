/**
 * What a level review's action changes, as plain data: the worker works the change out and the
 * settings dialog's draft keeps this, so a replay is cheap and needs no index.
 *
 * **A replay never overwrites a newer change.** The patch keeps what each record was (`was`), so a
 * replay at OK on a project changed elsewhere meanwhile (the Drawing index saved at once) is a
 * three-way merge, field by field:
 * - a field only the action changed takes the action's value; one only the other edit changed keeps
 *   that; one both changed keeps the newer edit's;
 * - a record the action changed and the other edit removed stays removed; one the action removes and
 *   the other edit changed stays (a level's `order` alone is not a change: any edit renumbers);
 * - a record the action adds is left out when its name is now another level's or rejected, or when
 *   another finding now classifies the same entry and field. A proposal saved on both sides keeps the
 *   newer values, and a Confirm still confirms it;
 * - a whole value (the grid, the dismissals) applies only if it is still as it was.
 *
 * On the project it was worked out on, it gives exactly the action's result. What this cannot settle
 * (two levels' aliases now colliding) the project's validation refuses at OK, and nothing is written.
 * Pure.
 */
import { patchProjectDocument, type ProjectDocument } from './project-document'
import { levelKey, levelNames, type ProjectLevel, type RejectedLevel } from './project-levels'

const ID_FIELDS = ['levels', 'findings', 'sheetLinks', 'rejectedLevels'] as const
const WHOLE_FIELDS = ['dismissedLevelMerges', 'grid'] as const

type IdField = (typeof ID_FIELDS)[number]
type PatchField = IdField | (typeof WHOLE_FIELDS)[number]
type Keyed = { id: string }

/**
 * One field's change: the whole value (null: none) and what it was, or the records changed and
 * removed, what those were (`was`), and the ids in their new order where the list's order changed.
 */
export type LevelReviewFieldPatch =
  | { whole: unknown; was: unknown }
  | { put: Keyed[]; remove: string[]; was: Keyed[]; order?: string[] }

export type LevelReviewPatch = Partial<Record<PatchField, LevelReviewFieldPatch>>

const hasIds = (list: readonly unknown[]): list is Keyed[] =>
  list.every((each) => typeof (each as Partial<Keyed> | null)?.id === 'string')

/** Records keep their identity through a draft's replays, so each is written out once. */
const texts = new WeakMap<object, string>()
function textOf(value: object): string {
  let text = texts.get(value)
  if (text === undefined) {
    text = JSON.stringify(value)
    texts.set(value, text)
  }
  return text
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** `current` with what the action changed from `was` to `next`, the newer edit's values kept. */
function mergedRecord(current: Keyed, was: Keyed | undefined, next: Keyed): Keyed {
  if (!was) {
    // Saved on both sides: no common past, so the newer values stand; a Confirm still confirms.
    const merged = { ...next, ...current } as Keyed & { status?: unknown }
    if ((next as { status?: unknown }).status === 'confirmed') merged.status = 'confirmed'
    return merged
  }
  if (textOf(current) === textOf(was)) return next
  const merged: Record<string, unknown> = { ...current }
  const [before, after, now] = [was, next, current] as unknown as Record<string, unknown>[]
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (same(before[key], after[key]) || !same(now[key], before[key])) continue
    if (after[key] === undefined) delete merged[key]
    else merged[key] = after[key]
  }
  return merged as unknown as Keyed
}

/** Whether the other edit changed a record the action removes. */
function changedSince(field: IdField, current: Keyed, was: Keyed | undefined) {
  if (!was) return true
  if (field !== 'levels') return textOf(current) !== textOf(was)
  const { order: _a, ...now } = current as ProjectLevel
  const { order: _b, ...before } = was as ProjectLevel
  return !same(now, before)
}

/** What a classification finding classifies; null for other kinds. */
function findingSlot(record: Keyed): string | null {
  const finding = record as unknown as {
    kind?: string
    field?: string
    entry?: { documentId: string; entryId: string }
  }
  if (finding.kind !== 'classification' || !finding.entry) return null
  return `${finding.field}|${finding.entry.documentId}|${finding.entry.entryId}`
}

const keysOfLevel = (level: Pick<ProjectLevel, 'name' | 'aliases'>) =>
  levelNames(level).flatMap((name) => levelKey(name) ?? [])

/** Whether a record the action adds is settled otherwise by now (see the file comment). */
function addedIsSettled(
  field: IdField,
  record: Keyed,
  list: readonly Keyed[],
  rejected: readonly RejectedLevel[],
  levels: readonly ProjectLevel[],
) {
  if (field === 'findings') {
    const slot = findingSlot(record)
    return !!slot && list.some((each) => findingSlot(each) === slot)
  }
  if (field !== 'levels' && field !== 'rejectedLevels') return false
  const named = field === 'levels' ? [...list, ...rejected] : levels
  const taken = new Set((named as ProjectLevel[]).flatMap(keysOfLevel))
  return keysOfLevel(record as ProjectLevel).some((key) => taken.has(key))
}

function withRecords(
  field: IdField,
  list: readonly Keyed[],
  change: Extract<LevelReviewFieldPatch, { put: unknown }>,
  rejected: readonly RejectedLevel[] = [],
  levels: readonly ProjectLevel[] = [],
) {
  const gone = new Set(change.remove)
  const was = new Map(change.was.map((each) => [each.id, each]))
  const changed = new Map(change.put.map((each) => [each.id, each]))
  const out: Keyed[] = []
  for (const each of list) {
    if (gone.has(each.id) && !changedSince(field, each, was.get(each.id))) continue
    const next = changed.get(each.id)
    out.push(next ? mergedRecord(each, was.get(each.id), next) : each)
    changed.delete(each.id)
  }
  for (const next of changed.values())
    if (!was.has(next.id) && !addedIsSettled(field, next, out, rejected, levels)) out.push(next)
  if (!change.order) return out
  const place = new Map(change.order.map((id, at) => [id, at]))
  return out
    .map((each, at) => ({ each, at }))
    .sort(
      (a, b) =>
        (place.get(a.each.id) ?? change.order!.length) -
          (place.get(b.each.id) ?? change.order!.length) || a.at - b.at,
    )
    .map(({ each }) => each)
}

/** What takes `before` to `after`, of the fields a level action can change. */
export function levelReviewPatch(
  before: ProjectDocument,
  after: ProjectDocument,
): LevelReviewPatch {
  const patch: LevelReviewPatch = {}
  for (const field of ID_FIELDS) {
    const was = (before[field] ?? []) as readonly unknown[]
    const now = (after[field] ?? []) as readonly unknown[]
    if (same(was, now)) continue
    if (!hasIds(was) || !hasIds(now)) {
      patch[field] = { whole: now, was }
      continue
    }
    const wasById = new Map(was.map((each) => [each.id, each]))
    const nowIds = new Set(now.map((each) => each.id))
    const put = now.filter((each) => !same(wasById.get(each.id), each))
    const remove = was.filter((each) => !nowIds.has(each.id)).map((each) => each.id)
    const touched = new Set([...put.map((each) => each.id), ...remove])
    const change = { put, remove, was: was.filter((each) => touched.has(each.id)) }
    const kept = withRecords(field, was, change)
    patch[field] = same(
      kept.map((each) => each.id),
      now.map((each) => each.id),
    )
      ? change
      : { ...change, order: now.map((each) => each.id) }
  }
  for (const field of WHOLE_FIELDS)
    if (!same(before[field] ?? null, after[field] ?? null))
      patch[field] = { whole: after[field] ?? null, was: before[field] ?? null }
  return patch
}

/** `project` with `patch` applied, sharing every field it leaves alone (see the file comment). */
export function applyLevelReviewPatch(
  project: ProjectDocument,
  patch: LevelReviewPatch,
): ProjectDocument {
  const fields: Record<string, unknown> = {}
  const remaining = (): RejectedLevel[] => {
    const change = patch.rejectedLevels
    const gone = new Set(change && 'remove' in change ? change.remove : [])
    return (project.rejectedLevels ?? []).filter((each) => !gone.has(each.id))
  }
  // Levels first: a rejection added next looks at them.
  for (const field of [...ID_FIELDS, ...WHOLE_FIELDS]) {
    const change = patch[field]
    if (!change) continue
    if ('whole' in change) {
      if (same(project[field] ?? null, change.was ?? (Array.isArray(change.whole) ? [] : null)))
        fields[field] = change.whole ?? undefined
      continue
    }
    fields[field] = withRecords(
      field as IdField,
      (project[field as IdField] ?? []) as readonly Keyed[],
      change,
      remaining(),
      (fields.levels ?? project.levels ?? []) as ProjectLevel[],
    )
  }
  return Object.keys(fields).length
    ? patchProjectDocument(project, fields as Parameters<typeof patchProjectDocument>[1])
    : project
}
