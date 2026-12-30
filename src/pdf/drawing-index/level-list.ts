/**
 * The project level list: the levels the drawing index proposes across a set, merged with the
 * levels saved on the project (`ProjectDocument.levels`, `persistence/project-levels.ts`), each
 * with its views by discipline, aspect and coverage; and Confirm all, which saves the list, every
 * view's level and the partial-to-overall links of each level in one change.
 *
 * - **Proposed from** the levels the view titles name (`IndexedView.level`, as classified), the
 *   levels readings of each page (`DocumentIndex.levels`: sections, elevations, level tables) and,
 *   for a structural plan's own level, its slab tags (the levels readings and spot elevations
 *   inside the view that name no level). A reading named by a bare P mark ("P6": a pile's or a
 *   pier's mark as often as a parking level) proposes a level only when a plan view carries it.
 * - **Aliases:** names sharing a key (`levelKey`: "L2", "LVL 2", "SECOND FLOOR") are one level; the
 *   names read beside the proposal's are its aliases. A saved level keeps its own names, and takes
 *   every reading that one of them names.
 * - **Order:** by name (`levelRank`: B2 < B1 < LEVEL 1 < … < ROOF), then the levels with an
 *   elevation by elevation among the places they hold; the saved levels keep their saved order
 *   among the places they hold.
 * - **Elevations per discipline:** each discipline's readings of the level (the median; a table
 *   before a section's tag), a saved elevation over them; a structural one from the level's slab
 *   tags where no section or table gives it. Readings of one discipline that differ (a section's
 *   tag against a table's row too) are a check. Each reading is kept as the level's evidence
 *   (`ListedLevel.evidence`: page, box, text, reader, confidence), never saved.
 * - **Framing plans (LG4):** a plan is the level its title names, a foundation plan naming none the
 *   lowest (`readViewTags`). A structural plan whose slab tags read another level's elevation (and
 *   not its own), or none within `LEVEL_TAG_MATCH_MM` of its own, is low confidence; its level
 *   lists first.
 *
 * - **Rejected** (`rejectLevelRows`): a level the person rejected (`ProjectDocument.rejectedLevels`)
 *   is kept apart from the list (`LevelList.rejected`) with the views naming it, which are at no
 *   level and not unplaced either; its names are no longer proposed. Restore drops the rejection.
 *
 * - **Merged** (`mergeLevelRows`): selected levels, saved or proposed, merged into the one chosen
 *   (`mergeProjectLevels`); a level remembers the levels merged into it (`ListedLevel.mergedFrom`),
 *   so a classification still naming a merged level's id reads the survivor.
 *
 * - **Renumbered** (`LevelListContext.levelShifts`): a page's level names are read through its
 *   issue's rule before they reach a level, so the later issue's L14 joins the earlier L13 with
 *   nothing merged or duplicated. A proposal's names are then the mapped ones;
 *   `persistence/level-shifts.ts` holds the rule.
 *
 * Pure: computed over the indexes, never saved but by Confirm (`confirmLevelRows`), Reject,
 * Restore and Merge.
 */
import type { PdfBox } from '../../integrations/pdf'
import {
  type LevelMergeProject,
  mergeProjectLevels,
  newestLevelId,
  type RecencyProject,
  type SuggestionLevel,
} from '../../persistence/level-merge'
import { type LevelShift, levelOfIssueName, levelShiftReader } from '../../persistence/level-shifts'
import {
  foldName,
  type LevelElevationSource,
  type LevelMerge,
  levelElevation,
  levelKey,
  levelOfName,
  levelRank,
  orderedLevels,
  type ProjectLevel,
  type ProjectLevelElevation,
  type RejectedLevel,
  rejectedLevelValuesOf,
} from '../../persistence/project-levels'
import { isSetDiscipline, type SetDiscipline } from '../../persistence/set-disciplines'
import {
  type ClassificationFinding,
  type ClassifiedEntry,
  type FindingEntryRef,
  isAgentFinding,
  type SetFinding,
  type SetSheetLink,
} from '../../persistence/set-findings'
import { type ProjectDocument, reviseProjectDocument } from '../../persistence/project-document'
import { formatLength } from '../../units/length'
import type { DocumentIndex, IndexedView } from './index-view'
import { classifyEntry, entryRef, type FindingsChange } from './panel-model'
import { MAX_RANGE_LEVELS, rangeLevelNames, viewLevelOf, viewLevelRangeOf } from './passes'
import { isTaggedPlan, readViewTags, type ViewTagContext, viewTarget } from './view-tags'

/** Elevations of one level and discipline within this are one (mm). */
export const LEVEL_SPREAD_MM = 50
/** A slab tag within this of a level's elevation is at that level (mm, about a foot). */
export const LEVEL_TAG_MATCH_MM = 300

/** A reading behind a level's elevation (`ListedLevel.evidence`, not saved), page mm. */
export interface LevelEvidence {
  discipline: SetDiscipline | null
  elevationMm: number
  documentId: string
  pageId: string
  sheetNumber: string | null
  boxMm: PdfBox
  /** The text as the page writes it; empty where an older reading kept none. */
  text: string
  /**
   * `level-table`: a level table's row; `level-tag`: a section's or elevation's level tag;
   * `slab-tag`: a slab tag or spot elevation inside one of the level's structural plans.
   */
  reader: 'level-table' | 'level-tag' | 'slab-tag'
  confidence: 'high' | 'medium' | 'low'
}

/** The evidence readers behind each elevation source (a saved one has none). */
export const EVIDENCE_READERS: Readonly<
  Record<LevelElevationSource, readonly LevelEvidence['reader'][]>
> = Object.freeze({
  table: ['level-table'],
  section: ['level-tag'],
  slab: ['slab-tag'],
  user: [],
})

/** A plan view as the level list shows it under its level. */
export interface LevelView {
  /** `documentId|entryId`. */
  key: string
  documentId: string
  documentName: string
  pageId: string
  sheetNumber: string | null
  view: IndexedView
  /** Its sheet's discipline (as classified). */
  discipline: string | null
  aspect: string | null
  coverage: string | null
  /** What the drawing itself reads for them: setting that again removes the classification. */
  aspectRead: string | null
  coverageRead: string | null
  /** The level it is at (a typical floor's lowest), or null (unplaced). */
  levelId: string | null
  /**
   * Every level it is at, lowest first (LG19): a typical floor's range ("LEVEL 20-35") is listed
   * under each; `[levelId]` for one level; empty when unplaced.
   */
  levelIds: string[]
  /** A typical floor's first and last level names ("LEVEL 20", "LEVEL 35"), or null. */
  range: { from: string; to: string } | null
  /** The level text its title (or a classification) names. */
  levelText: string | null
  /** The level classification over it, or null. */
  finding: ClassificationFinding | null
  /** Its level is confirmed: a classification by the user (or checked) naming this level. */
  confirmed: boolean
  /** Why its level is in doubt (LG4: "slab tags read 112′-0″, LEVEL 3’s"), or null. */
  doubt: string | null
  /** The structural slab elevation read inside it (mm), or null. */
  slabMm: number | null
  /** The readings `slabMm` is the median of. */
  slabEvidence?: LevelEvidence[]
  /** The entry a classification of it names, and what it is kept against. */
  ref: FindingEntryRef
  target: ClassifiedEntry
}

/** A level of the list: saved, proposed, or both. */
export interface ListedLevel {
  id: string
  name: string
  aliases: string[]
  /** Its place from the lowest (0). */
  order: number
  /** Per discipline: the saved one, else the drawings'. */
  elevations: ProjectLevelElevation[]
  /** `proposed`: not saved; `saved`: kept with edits, not confirmed; `confirmed`; `rejected`. */
  status: 'proposed' | 'saved' | 'confirmed' | 'rejected'
  /** The saved level, or null. */
  saved: ProjectLevel | null
  views: LevelView[]
  /** What is in doubt about it, in words (differing elevations, views in doubt). */
  checks: string[]
  /** The levels merged into it (its saved level's, LM2); absent when none. */
  mergedFrom?: LevelMerge[]
  /** The readings of its elevations, every discipline's (not saved). */
  evidence?: LevelEvidence[]
}

export interface LevelList {
  /** Lowest first. */
  levels: ListedLevel[]
  /** Plan views of no level (but those naming a rejected level). */
  unplaced: LevelView[]
  /** The rejected levels, lowest first by name, each with the views naming it (at no level). */
  rejected: ListedLevel[]
  /** A plan view's place, by `documentId|entryId`. */
  view(documentId: string, entryId: string): LevelView | undefined
}

/** What the list is read with: the view tags' context and the project's saved levels. */
export interface LevelListContext extends Omit<ViewTagContext, 'levels'> {
  levels?: readonly ProjectLevel[]
  /** The levels rejected from the proposals (`ProjectDocument.rejectedLevels`). */
  rejectedLevels?: readonly RejectedLevel[]
  /** The project's renumbering rules (`ProjectDocument.levelShifts`, RL12). */
  levelShifts?: readonly LevelShift[]
}

/** A level's elevation in words (feet and inches, as the drawings of the set write them). */
export const elevationText = (mm: number): string =>
  formatLength(mm, 'imperial', { notation: 'marks', imperialDenominator: 8 })

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

const inside = (box: PdfBox, at: { minX: number; minY: number; maxX: number; maxY: number }) => {
  const x = (at.minX + at.maxX) / 2
  const y = (at.minY + at.maxY) / 2
  return x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY
}

/**
 * The level a reading's name names ("LEVEL 9", "ROOF", "B3 - 8TH STREET" → "LEVEL B3"), or null
 * for what names none ("T.O. SLAB", a spot elevation's note).
 */
export function readingLevelName(name: string): string | null {
  const titled = viewLevelOf(name)
  if (titled) return titled
  const bare = /^(LL|UL|[BLP])-?(\d{1,3}[A-Z]?)\b/i.exec(name.trim().toUpperCase())
  if (!bare) return null
  return bare[1] === 'L' ? `LEVEL ${bare[2]}` : `LEVEL ${bare[1]}${bare[2]}`
}

/** A reading's name that is a bare P mark, not a level word with it ("LEVEL P6"). */
const bareParkingMark = (name: string) =>
  /^P-?\d{1,3}[A-Z]?\b/i.test(name.trim()) && !viewLevelOf(name)

/** A proposal's id from its key ("level-2", "level-b2", "level-roof"). */
const proposalId = (key: string) =>
  `level-${key
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')}`

interface Gathered {
  key: string
  saved: ProjectLevel | null
  rejected: RejectedLevel | null
  /** Names and how often each was read (views first). */
  names: Map<string, number>
  viewNames: Map<string, number>
  readings: LevelEvidence[]
}

/** The level list of `indexes` (see the file comment). */
export function readLevelList(
  indexes: readonly DocumentIndex[],
  context: LevelListContext = {},
): LevelList {
  const saved = context.levels ?? []
  const rejectedLevels = context.rejectedLevels ?? []
  const { levels: _, rejectedLevels: _rejected, ...tagContext } = context
  const first = readViewTags(indexes, tagContext)
  const gathered = new Map<string, Gathered>()
  const shifted = levelShiftReader(context.levelShifts, context.register)
  /** A name on a page in the project's frame (RL12), as it is unless an issue's rule reaches it. */
  const mappedName = (documentId: string, pageId: string, text: string) => {
    const isId = rejectedLevels.some((level) => level.id === text)
    return shifted && !isId ? shifted.name(documentId, pageId, text) : text
  }
  /**
   * The entry a name goes to: a saved level naming it, a rejected one, else its key's proposal.
   * `page`: where it was read, for its issue's rule (RL12); an id needs none.
   */
  const entryOf = (
    text: string,
    page?: { documentId: string; pageId: string },
  ): Gathered | null => {
    const issueId = page && shifted ? shifted.issueOf(page.documentId, page.pageId) : null
    const owner = levelOfIssueName(saved, context.levelShifts, issueId, text)
    const base = page ? mappedName(page.documentId, page.pageId, text) : text
    const refused = owner ? null : levelOfName(rejectedLevels, base)
    const key = owner ? `saved:${owner.id}` : refused ? `rejected:${refused.id}` : levelKey(base)
    if (!key) return null
    let entry = gathered.get(key)
    if (!entry) {
      entry = {
        key,
        saved: owner,
        rejected: refused,
        names: new Map(),
        viewNames: new Map(),
        readings: [],
      }
      gathered.set(key, entry)
    }
    return entry
  }
  for (const level of saved) entryOf(level.id)
  for (const level of rejectedLevels) entryOf(level.id)
  /** Readings named by a bare P mark, kept until every plan view's level is known (RY11). */
  const parked: { entry: Gathered; named: string; evidence: LevelEvidence }[] = []
  const seen = new Set<string>()
  for (const index of indexes) {
    if (seen.has(index.documentId)) continue
    seen.add(index.documentId)
    const pageDiscipline = new Map<string, SetDiscipline | null>()
    const pageSheet = new Map<string, string | null>()
    for (const sheet of index.sheets ?? []) {
      pageSheet.set(sheet.pageId, sheet.sheetNumber)
      const discipline = first.sheet(index.documentId, sheet.entryId)?.discipline.value ?? null
      pageDiscipline.set(sheet.pageId, isSetDiscipline(discipline) ? discipline : null)
      for (const view of sheet.views ?? []) {
        if (!isTaggedPlan(view) && view.kind !== 'rcp') continue
        const tagged = first.view(index.documentId, view.entryId)?.level
        const text = tagged?.value ?? null
        // A foundation plan is the lowest level (LG4), not a level of its own.
        if (!text || levelKey(text) === 'FOUNDATION') continue
        const range = first.view(index.documentId, view.entryId)?.levelRange ?? null
        // A view's list by hand (PLV8) keeps what its title names to the levels it holds, so a level
        // taken off this view is no longer proposed by it. Its value may be another of them by now,
        // so the title's range is read again.
        const held = tagged?.finding?.levels
        const titled = held ? viewLevelRangeOf(view.title) : null
        const heldIds = new Set(held)
        const names = held
          ? [...new Set([text, ...(titled ? rangeLevelNames(titled) : [])])].filter((each) => {
              const key = levelKey(each)
              return heldIds.has(each) || (!!key && heldIds.has(proposalId(key)))
            })
          : // A typical floor names its lowest level, and every level up to its last (LG19).
            [text, ...(range ? rangeLevelNames(range).slice(1) : [])]
        for (const name of names) {
          // A classification already names the project's level: no rule applies to it (RL12).
          const page = tagged?.finding
            ? undefined
            : { documentId: index.documentId, pageId: sheet.pageId }
          const entry = entryOf(name, page)
          if (!entry) continue
          const named = foldName(page ? mappedName(page.documentId, page.pageId, name) : name)
          if (saved.some((level) => level.id === name)) continue
          entry.names.set(named, (entry.names.get(named) ?? 0) + 1)
          entry.viewNames.set(named, (entry.viewNames.get(named) ?? 0) + 1)
        }
      }
    }
    for (const page of index.levels ?? [])
      for (const reading of page.levels) {
        const name = readingLevelName(reading.name)
        if (!name) continue
        const entry = entryOf(name, { documentId: index.documentId, pageId: page.pageId })
        if (!entry) continue
        // A rule reaches the level's name; what else the page writes beside it stays out then.
        const mapped = mappedName(index.documentId, page.pageId, name)
        const named = foldName(mapped === name ? reading.name : mapped)
        const evidence: LevelEvidence = {
          discipline: pageDiscipline.get(page.pageId) ?? null,
          elevationMm: reading.elevationMm,
          documentId: index.documentId,
          pageId: page.pageId,
          sheetNumber: pageSheet.get(page.pageId) ?? null,
          boxMm: reading.boxMm,
          text: reading.text ?? '',
          reader: reading.source === 'table' ? 'level-table' : 'level-tag',
          confidence: reading.confidence,
        }
        if (bareParkingMark(reading.name)) {
          parked.push({ entry, named, evidence })
          continue
        }
        entry.names.set(named, (entry.names.get(named) ?? 0) + 1)
        entry.readings.push(evidence)
      }
  }
  // RY11: "P6" alone is a pile's or a pier's mark as often as a parking level's: it is a level
  // only when a plan view of the set carries that name (or a saved level does).
  for (const { entry, named, evidence } of parked) {
    if (!entry.viewNames.size && !entry.saved) continue
    entry.names.set(named, (entry.names.get(named) ?? 0) + 1)
    entry.readings.push(evidence)
  }

  // Each level with its names and elevations.
  const levels: (ListedLevel & { rank: number; sortMm: number | null })[] = []
  const rejected: ListedLevel[] = []
  for (const entry of gathered.values()) {
    if (entry.rejected) {
      const { id, name, aliases } = entry.rejected
      rejected.push({
        id,
        name,
        aliases: [...(aliases ?? [])],
        order: 0,
        elevations: [],
        status: 'rejected',
        saved: null,
        views: [],
        checks: [],
      })
      continue
    }
    const own = entry.saved
    if (!own && !entry.viewNames.size && !entry.readings.length) continue
    const byCount = (map: Map<string, number>) =>
      [...map.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([n]) => n)
    const name =
      own?.name ?? byCount(entry.viewNames)[0] ?? readingLevelName(byCount(entry.names)[0]) ?? ''
    if (!name) continue
    const aliases = own
      ? [...(own.aliases ?? [])]
      : byCount(entry.names)
          .filter((each) => foldName(each) !== foldName(name))
          .filter((each, at, list) => list.findIndex((o) => foldName(o) === foldName(each)) === at)
          .slice(0, 10)
    const checks: string[] = []
    const elevations: ProjectLevelElevation[] = []
    const disciplines = new Set(entry.readings.map((reading) => reading.discipline ?? 'other'))
    for (const discipline of disciplines) {
      const readings = entry.readings.filter(
        (reading) => (reading.discipline ?? 'other') === discipline,
      )
      const tables = readings.filter((reading) => reading.reader === 'level-table')
      const chosen = tables.length ? tables : readings
      const values = chosen.map((reading) => reading.elevationMm)
      // Every reading counts for the check: a section's tag against the table's row too.
      const all = readings.map((reading) => reading.elevationMm)
      if (Math.max(...all) - Math.min(...all) > LEVEL_SPREAD_MM)
        checks.push(
          `${discipline} elevations read differ: ${[...new Set(all)].map(elevationText).join(', ')}`,
        )
      const source: LevelElevationSource = tables.length ? 'table' : 'section'
      elevations.push({
        discipline: discipline as SetDiscipline,
        elevationMm: median(values),
        source,
      })
    }
    for (const kept of own?.elevations ?? []) {
      const at = elevations.findIndex((each) => each.discipline === kept.discipline)
      if (at >= 0) elevations[at] = { ...kept }
      else elevations.push({ ...kept })
    }
    const id = own?.id ?? proposalId(entry.key)
    levels.push({
      id,
      name,
      aliases,
      order: 0,
      elevations,
      status: own ? (own.status === 'confirmed' ? 'confirmed' : 'saved') : 'proposed',
      saved: own,
      views: [],
      checks,
      ...(own?.mergedFrom && { mergedFrom: own.mergedFrom }),
      evidence: [...entry.readings],
      rank: levelRank(name),
      sortMm: sortElevation(elevations),
    })
  }
  // Order: by name, then by elevation among the places the levels with one hold, then the saved
  // levels in their saved order among the places they hold.
  levels.sort((a, b) => a.rank - b.rank || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  reorderAmong(
    levels,
    (level) => level.sortMm !== null,
    (a, b) => (a.sortMm as number) - (b.sortMm as number),
  )
  reorderAmong(
    levels,
    (level) => !!level.saved,
    (a, b) => (a.saved as ProjectLevel).order - (b.saved as ProjectLevel).order,
  )
  levels.forEach((level, order) => {
    level.order = order
  })
  const listed: ListedLevel[] = levels.map(({ rank: _rank, sortMm: _mm, ...level }) => level)

  // The views at each level, with the framing plans' check (LG4).
  const tags = readViewTags(indexes, { ...tagContext, levels: listed })
  const byId = new Map(listed.map((level) => [level.id, level]))
  const unplaced: LevelView[] = []
  const views = new Map<string, LevelView>()
  seen.clear()
  for (const index of indexes) {
    if (seen.has(index.documentId)) continue
    seen.add(index.documentId)
    for (const sheet of index.sheets ?? [])
      for (const view of sheet.views ?? []) {
        if (!isTaggedPlan(view) && view.kind !== 'rcp') continue
        const viewTags = tags.view(index.documentId, view.entryId)
        if (!viewTags) continue
        const finding = viewTags.level.finding
        // A view's list by hand (PLV8), read through the list: a merged level as its survivor, a
        // rejected one not at all (until restored). Its level is its lowest.
        const held = finding?.levels
          ? [...new Set(finding.levels.flatMap((each) => levelOfName(listed, each) ?? []))].sort(
              (a, b) => a.order - b.order,
            )
          : null
        const tagged = viewTags.levelId ? byId.get(viewTags.levelId) : undefined
        const onPage = (levels: readonly ListedLevel[], text: string | null | undefined) =>
          shifted
            ? shifted.levelOf(levels, index.documentId, sheet.pageId, text)
            : levelOfName(levels, text)
        const ranged =
          !held && tagged && viewTags.levelRange
            ? levelsOfRange(listed, viewTags.levelRange, (text) => onPage(listed, text))
            : []
        const covered = held ?? (ranged.length ? ranged : tagged ? [tagged] : [])
        const level = covered[0] as ListedLevel | undefined
        const structural =
          viewTags.discipline === 'structural' ||
          view.planType === 'framing' ||
          view.planType === 'foundation'
        const slab = structural
          ? slabElevation(index, sheet.pageId, sheet.sheetNumber, viewTags.discipline, view)
          : null
        const row: LevelView = {
          key: `${index.documentId}|${view.entryId}`,
          documentId: index.documentId,
          documentName: index.name,
          pageId: sheet.pageId,
          sheetNumber: sheet.sheetNumber,
          view,
          discipline: viewTags.discipline,
          aspect: viewTags.aspect.value,
          coverage: viewTags.coverage.value,
          aspectRead: viewTags.aspect.read,
          coverageRead: viewTags.coverage.read,
          levelId: level?.id ?? null,
          levelIds: covered.map((each) => each.id),
          range:
            covered.length > 1
              ? { from: covered[0].name, to: covered[covered.length - 1].name }
              : null,
          levelText: viewTags.level.value,
          finding,
          confirmed:
            !!finding &&
            !isAgentFinding(finding) &&
            !!level &&
            (!!held ||
              levelOfIssueName(listed, context.levelShifts, null, finding.value)?.id === level.id),
          doubt: null,
          slabMm: slab?.mm ?? null,
          ...(slab && { slabEvidence: slab.evidence }),
          ref: entryRef(index.documentId, {
            pageId: sheet.pageId,
            entryId: view.entryId,
            boxMm: view.boxMm,
          }),
          target: viewTarget(index.documentId, view, viewTags.sheetKey),
        }
        if (level && slab && !row.confirmed) row.doubt = slabDoubt(listed, level, slab.mm)
        views.set(row.key, row)
        for (const each of covered) (byId.get(each.id) as ListedLevel).views.push(row)
        if (level) continue
        const refused = levelOfName(rejected, viewTags.mappedLevel ?? viewTags.level.value)
        if (refused) refused.views.push(row)
        else unplaced.push(row)
      }
  }
  for (const level of listed) {
    const doubtful = level.views.filter((view) => view.doubt)
    if (doubtful.length)
      level.checks.push(
        `level read from the title; slab tags point elsewhere on ${doubtful
          .map((view) => view.sheetNumber ?? view.view.title ?? view.view.id)
          .join(', ')}`,
      )
    // A structural elevation from the level's own slab tags where nothing else gives one.
    if (!level.elevations.some((each) => each.discipline === 'structural')) {
      const slabbed = level.views.filter((view) => view.slabMm !== null && !view.doubt)
      if (slabbed.length) {
        level.elevations.push({
          discipline: 'structural',
          elevationMm: median(slabbed.map((view) => view.slabMm as number)),
          source: 'slab',
        })
        level.evidence = [
          ...(level.evidence ?? []),
          ...slabbed.flatMap((view) => view.slabEvidence ?? []),
        ]
      }
    }
  }
  rejected.sort((a, b) => levelRank(a.name) - levelRank(b.name) || (a.name < b.name ? -1 : 1))
  rejected.forEach((level, order) => {
    level.order = order
  })
  return {
    levels: listed,
    unplaced,
    rejected,
    view: (documentId, entryId) => views.get(`${documentId}|${entryId}`),
  }
}

export { MAX_RANGE_LEVELS, rangeLevelNames }

/**
 * The levels a typical floor's range covers, lowest first (LG19, PLV7, PLV8): each its names name, so
 * a rejected level drops out wherever it sits, an end too. A range whose names are not numbers gives
 * only its ends: every level between them, when both are still listed. No Reference level (PLV9).
 */
function levelsOfRange(
  listed: readonly ListedLevel[],
  range: { from: string; to: string },
  named: (text: string) => ListedLevel | null,
): ListedLevel[] {
  const names = rangeLevelNames(range)
  const read = [...new Set(names.flatMap((name) => named(name) ?? []))].sort(
    (a, b) => a.order - b.order,
  )
  const levels =
    names.length === 2 && read.length === 2 ? listed.slice(read[0].order, read[1].order + 1) : read
  return levels.filter((level) => level.saved?.role !== 'reference')
}

/** The elevation a level sorts by: the architectural, else the structural, else any. */
function sortElevation(elevations: readonly ProjectLevelElevation[]): number | null {
  return (
    levelElevation({ elevations: [...elevations] }, 'architectural')?.elevationMm ??
    levelElevation({ elevations: [...elevations] }, 'structural')?.elevationMm ??
    null
  )
}

/** `list` with the items `picked` holds re-sorted by `compare` among their own places, in place. */
function reorderAmong<T>(
  list: T[],
  picked: (item: T) => boolean,
  compare: (a: T, b: T) => number,
): void {
  const places = list.flatMap((item, at) => (picked(item) ? [at] : []))
  const sorted = places.map((at) => list[at]).sort(compare)
  places.forEach((at, i) => {
    list[at] = sorted[i]
  })
}

type PageLevels = NonNullable<DocumentIndex['levels']>[number]
type PageSpot = DocumentIndex['spots'][number]
const slabReadings = new WeakMap<
  DocumentIndex,
  { levels: Map<string, PageLevels[]>; spots: Map<string, PageSpot[]> }
>()

/** A document's levels readings and spot elevations by page, in order: kept with its index. */
function slabReadingsByPage(index: DocumentIndex) {
  let held = slabReadings.get(index)
  if (!held) {
    held = { levels: new Map(), spots: new Map() }
    for (const page of index.levels ?? []) {
      const list = held.levels.get(page.pageId)
      if (list) list.push(page)
      else held.levels.set(page.pageId, [page])
    }
    for (const spot of index.spots) {
      const list = held.spots.get(spot.pageId)
      if (list) list.push(spot)
      else held.spots.set(spot.pageId, [spot])
    }
    slabReadings.set(index, held)
  }
  return held
}

/**
 * The slab elevation read inside a structural plan (mm): the median of the page's levels readings
 * inside the view that name no level ("T.O. SLAB EL. 99′-8″") and its spot elevations, with those
 * readings; null when none is read.
 */
function slabElevation(
  index: DocumentIndex,
  pageId: string,
  sheetNumber: string | null,
  discipline: string | null,
  view: IndexedView,
): { mm: number; evidence: LevelEvidence[] } | null {
  const evidence: LevelEvidence[] = []
  const of = (
    elevationMm: number,
    boxMm: PdfBox,
    text: string,
    confidence: LevelEvidence['confidence'],
  ): LevelEvidence => ({
    discipline: isSetDiscipline(discipline) ? discipline : 'structural',
    elevationMm,
    documentId: index.documentId,
    pageId,
    sheetNumber,
    boxMm,
    text,
    reader: 'slab-tag',
    confidence,
  })
  const pages = slabReadingsByPage(index)
  for (const page of pages.levels.get(pageId) ?? [])
    for (const reading of page.levels)
      if (inside(view.boxMm, reading.boxMm) && !readingLevelName(reading.name))
        evidence.push(
          of(reading.elevationMm, reading.boxMm, reading.text ?? '', reading.confidence),
        )
  for (const spot of pages.spots.get(pageId) ?? [])
    if (inside(view.boxMm, spot.boxMm))
      evidence.push(of(spot.valueMm, spot.boxMm, spot.text, spot.confidence))
  return evidence.length ? { mm: median(evidence.map((each) => each.elevationMm)), evidence } : null
}

/**
 * Why a structural plan's level is in doubt (LG4): its slab tags read another level's elevation
 * (within `LEVEL_TAG_MATCH_MM`) and not its own, or neither its own nor another's; null when they
 * agree or say nothing (its level has no structural elevation).
 */
function slabDoubt(
  levels: readonly ListedLevel[],
  level: ListedLevel,
  slabMm: number,
): string | null {
  const at = (each: ListedLevel) => levelElevation(each, 'structural')?.elevationMm ?? null
  const own = at(level)
  if (own !== null && Math.abs(own - slabMm) <= LEVEL_TAG_MATCH_MM) return null
  let nearest: ListedLevel | null = null
  let best = Number.POSITIVE_INFINITY
  for (const each of levels) {
    const mm = at(each)
    if (mm === null || each.id === level.id) continue
    const off = Math.abs(mm - slabMm)
    if (off < best) {
      best = off
      nearest = each
    }
  }
  if (!nearest || best > LEVEL_TAG_MATCH_MM)
    return own === null
      ? null
      : `slab tags read ${elevationText(slabMm)}, not ${level.name}’s ${elevationText(own)}`
  return `slab tags read ${elevationText(slabMm)}, ${nearest.name}’s elevation`
}

/** Levels in doubt first, then highest first, as a section reads them (the panel's order). */
export function levelsForReview(list: LevelList): ListedLevel[] {
  const high = [...list.levels].reverse()
  return [...high.filter((level) => level.checks.length), ...high.filter((l) => !l.checks.length)]
}

/** A level of the list as saved, with `status`, at `order` (`ProjectLevel`). */
export const savedLevelOf = (
  level: ListedLevel,
  order: number,
  status: ProjectLevel['status'],
): ProjectLevel => ({
  id: level.id,
  name: level.name,
  ...(level.aliases.length ? { aliases: [...level.aliases] } : {}),
  order,
  ...(level.elevations.length ? { elevations: level.elevations.map((each) => ({ ...each })) } : {}),
  status,
  ...(level.saved?.role && { role: level.saved.role }),
  ...(level.saved?.upToLevelId !== undefined && { upToLevelId: level.saved.upToLevelId }),
  ...(level.saved?.heightMm !== undefined && { heightMm: level.saved.heightMm }),
  ...(level.saved?.deductAboveMm !== undefined && { deductAboveMm: level.saved.deductAboveMm }),
  ...(level.saved?.mergedFrom?.length && { mergedFrom: structuredClone(level.saved.mergedFrom) }),
})

/** The levels as saved: every level of the list, confirmed, in its order (`ProjectLevel`). */
export function savedLevelsOf(
  list: LevelList,
  status: ProjectLevel['status'] = 'confirmed',
): ProjectLevel[] {
  return list.levels.map((level, order) => savedLevelOf(level, order, status))
}

/** What Confirm all changes: the level list, the findings and the sheet links, and how many. */
export type LevelListChange =
  | {
      levels: ProjectLevel[]
      findings: SetFinding[]
      sheetLinks: SetSheetLink[]
      confirmed: { levels: number; views: number; links: number }
      /** The rejected levels, when the change rejects or restores any (`rejectLevelRows`). */
      rejectedLevels?: RejectedLevel[]
      /** The dismissed merge suggestions, when the change merges levels (`mergeLevelRows`). */
      dismissedLevelMerges?: [string, string][]
      /** What a merge did (`mergeLevelRows`): the names, classifications moved and conflicts. */
      merge?: { into: string; levelNames: string[]; moved: number; conflicts: string[] }
    }
  | { refusal: string }

/**
 * `project` after a change that is no refusal: its levels, findings and sheet links, and its
 * rejected levels and dismissed merges when the change has them. The Drawing index's one undo step
 * (`editLevels`) and the settings page's draft write it the same way.
 */
export function applyLevelListChange(
  project: ProjectDocument,
  change: Exclude<LevelListChange, { refusal: string }>,
): ProjectDocument {
  return reviseProjectDocument(project, (draft) => {
    draft.levels = change.levels
    draft.findings = change.findings
    draft.sheetLinks = change.sheetLinks
    if (change.rejectedLevels) draft.rejectedLevels = change.rejectedLevels
    if (change.dismissedLevelMerges) draft.dismissedLevelMerges = change.dismissedLevelMerges
  })
}

/**
 * The level list of `project` over `indexes`, from what it has saved. `findings`: what the views
 * are classified by when not the project's own (the Drawing index's, followed to the current
 * revisions, for what it shows); a change is always worked out on the saved ones.
 */
export function levelListOfProject(
  indexes: readonly DocumentIndex[],
  project: Pick<
    ProjectDocument,
    'findings' | 'sheets' | 'members' | 'levels' | 'rejectedLevels' | 'levelShifts'
  >,
  aspects: LevelListContext['aspects'],
  findings: readonly SetFinding[] | undefined = project.findings,
): LevelList {
  return readLevelList(indexes, {
    findings,
    register: project.sheets,
    members: project.members,
    aspects,
    levels: project.levels,
    rejectedLevels: project.rejectedLevels,
    levelShifts: project.levelShifts,
  })
}

/** A level's row in the Levels tab (its views' rows are their keys). */
export const levelRowKey = (levelId: string): string => `level:${levelId}`

/**
 * Confirm all: every level of the list saved as confirmed, every plan view's level set by the user
 * to its level's id (kept against the register sheet, `classifyEntry`'s target) where it is not
 * confirmed yet, and every unchecked sheet-to-sheet link whose two views are at one level checked.
 * One change, so one undo step.
 */
export function confirmLevelList(
  project: {
    findings?: readonly SetFinding[]
    sheetLinks?: readonly SetSheetLink[]
    levels?: readonly ProjectLevel[]
  },
  list: LevelList,
  newId?: () => string,
): LevelListChange {
  return confirmLevelRows(project, list, null, newId)
}

/**
 * A typical floor whose lowest level was rejected, as a list by hand: classified at the lowest level
 * left, its title would no longer give its range (`ViewTags.levelRange`). It holds the rejected levels
 * of the range too, which read as nothing until restored.
 */
function rangeHeldWithoutItsLowest(list: LevelList, view: LevelView): string[] | undefined {
  const range = view.finding ? null : viewLevelRangeOf(view.view.title)
  if (!range || !levelOfName(list.rejected, range.from)) return undefined
  const gone = rangeLevelNames(range).flatMap((name) => levelOfName(list.rejected, name)?.id ?? [])
  return [...new Set([...gone, ...view.levelIds])]
}

/**
 * Confirm on the Levels tab's selected rows (`keys`: `levelRowKey`s and views' keys; null: every
 * row, Confirm all). A level's row confirms the level as Confirm all does, with its views and the
 * links between them; a view's row alone confirms its level only (by the level's id when saved,
 * else its name, as `placeView`), and a link whose two views are both chosen. The other saved
 * levels stay as saved; the proposals not chosen stay unsaved. One change, so one undo step.
 */
export function confirmLevelRows(
  project: {
    findings?: readonly SetFinding[]
    sheetLinks?: readonly SetSheetLink[]
    levels?: readonly ProjectLevel[]
  },
  list: LevelList,
  keys: ReadonlySet<string> | null,
  newId?: () => string,
): LevelListChange {
  const chosen = (key: string) => !keys || keys.has(key)
  let findings: readonly SetFinding[] = project.findings ?? []
  let views = 0
  for (const level of list.levels) {
    const whole = chosen(levelRowKey(level.id))
    const value = whole || level.saved ? level.id : level.name
    for (const view of level.views) {
      // A typical floor is classified at its lowest level only, which keeps its range (LG19).
      if (view.levelId !== level.id) continue
      if (!whole && !chosen(view.key)) continue
      if (view.confirmed && (view.finding?.levels || view.finding?.value === value)) continue
      const next: FindingsChange = classifyEntry(
        findings,
        view.ref,
        'level',
        value,
        newId,
        view.target,
        rangeHeldWithoutItsLowest(list, view),
      )
      if ('refusal' in next) return next
      findings = next.findings
      views++
    }
  }
  let links = 0
  const sheetLinks = (project.sheetLinks ?? []).map((link) => {
    if (link.kind !== 'sheet' || link.confirmed || !link.pdf.viewId || !link.to.viewId) return link
    const from = list.view(link.pdf.documentId, link.pdf.viewId)
    const to = list.view(link.to.documentId, link.to.viewId)
    if (!from?.levelId || from.levelId !== to?.levelId) return link
    if (!chosen(levelRowKey(from.levelId)) && !(chosen(from.key) && chosen(to.key))) return link
    links++
    return { ...link, confirmed: true as const }
  })
  const before = new Map((project.levels ?? []).map((level) => [level.id, level]))
  const confirmed = savedLevelsOf(list)
  const levels = keys
    ? list.levels
        .flatMap((level, at) =>
          keys.has(levelRowKey(level.id)) ? [confirmed[at]] : level.saved ? [level.saved] : [],
        )
        .map((level, order) => ({ ...level, order }))
    : confirmed
  const changed = levels.filter(
    (level) =>
      chosen(levelRowKey(level.id)) &&
      JSON.stringify(before.get(level.id)) !== JSON.stringify(level),
  ).length
  return {
    levels,
    findings: [...findings],
    sheetLinks,
    confirmed: { levels: changed, views, links },
  }
}

/**
 * Reject on the Levels tab's selected level rows: each level not rejected yet leaves the saved list
 * (when saved) for the rejected ones, with its names, and the level classifications of its views
 * naming it are dropped (they read their titles again, which name a rejected level: at no level).
 * Views' rows and the rejected are left. One change, so one undo step.
 */
export function rejectLevelRows(
  project: {
    findings?: readonly SetFinding[]
    sheetLinks?: readonly SetSheetLink[]
    levels?: readonly ProjectLevel[]
    rejectedLevels?: readonly RejectedLevel[]
  },
  list: LevelList,
  keys: ReadonlySet<string>,
): LevelListChange {
  const chosen = list.levels.filter((level) => keys.has(levelRowKey(level.id)))
  if (!chosen.length) return { refusal: 'Select a level to reject.' }
  const ids = new Set(chosen.map((level) => level.id))
  let findings: readonly SetFinding[] = project.findings ?? []
  let views = 0
  for (const level of chosen)
    for (const view of level.views) {
      if (view.levelId !== level.id || !view.finding) continue
      // A view's list by hand stays: the rejected level drops out when read, and Restore brings it back.
      if (view.finding.levels) continue
      const next = placeView(findings, view, null)
      if ('refusal' in next) return next
      findings = next.findings
      views++
    }
  return {
    levels: (project.levels ?? []).filter((level) => !ids.has(level.id)),
    findings: [...findings],
    sheetLinks: [...(project.sheetLinks ?? [])],
    confirmed: { levels: chosen.length, views, links: 0 },
    rejectedLevels: [
      ...(project.rejectedLevels ?? []),
      ...chosen.map(({ id, name, aliases, saved }) => {
        // A saved level's values and hand-typed elevations wait here for Restore (PLV8).
        const values = saved ? rejectedLevelValuesOf(saved) : {}
        return {
          id,
          name,
          ...(aliases.length ? { aliases: [...aliases] } : {}),
          ...values,
          ...(saved && Object.keys(values).length ? { order: saved.order } : {}),
        }
      }),
    ],
  }
}

/**
 * Restore on the selected rejected levels: proposed from the drawings again, and one holding values
 * saved again with them (Edited), at its old place (PLV8), so an Up to naming it reads again. One
 * undo step.
 */
export function restoreLevelRows(
  project: {
    findings?: readonly SetFinding[]
    sheetLinks?: readonly SetSheetLink[]
    levels?: readonly ProjectLevel[]
    rejectedLevels?: readonly RejectedLevel[]
  },
  keys: ReadonlySet<string>,
): LevelListChange {
  const rejected = project.rejectedLevels ?? []
  const kept = rejected.filter((level) => !keys.has(levelRowKey(level.id)))
  if (kept.length === rejected.length) return { refusal: 'Select a rejected level to restore.' }
  const levels = orderedLevels(project.levels ?? [])
  const withValues = rejected
    .filter(
      (level) =>
        keys.has(levelRowKey(level.id)) && Object.keys(rejectedLevelValuesOf(level)).length,
    )
    .sort((a, b) => (a.order ?? levels.length) - (b.order ?? levels.length))
  for (const level of withValues)
    levels.splice(Math.min(level.order ?? levels.length, levels.length), 0, {
      id: level.id,
      name: level.name,
      ...(level.aliases?.length ? { aliases: [...level.aliases] } : {}),
      order: 0,
      status: 'proposed',
      ...rejectedLevelValuesOf(level),
    })
  return {
    levels: withValues.length ? levels.map((level, order) => ({ ...level, order })) : levels,
    findings: [...(project.findings ?? [])],
    sheetLinks: [...(project.sheetLinks ?? [])],
    confirmed: { levels: rejected.length - kept.length, views: 0, links: 0 },
    rejectedLevels: kept,
  }
}

/** How many of the chosen rows Confirm would change (a level with its views counts once). */
export function levelRowsToConfirm(list: LevelList, keys: ReadonlySet<string>): number {
  let count = 0
  for (const level of list.levels) {
    const own = level.views.filter((view) => view.levelId === level.id && !view.confirmed)
    if (keys.has(levelRowKey(level.id))) {
      if (level.status !== 'confirmed' || own.length) count++
    } else count += own.filter((view) => keys.has(view.key)).length
  }
  return count
}

/**
 * A view placed at another level by hand: its level classification set to the level's id when the
 * level is saved, else to its name (which the proposal's id is derived from), kept against the
 * register sheet. Null `level`: back to the drawing's reading.
 */
export function placeView(
  findings: readonly SetFinding[],
  view: LevelView,
  level: Pick<ListedLevel, 'id' | 'name' | 'saved'> | null,
  newId?: () => string,
): FindingsChange {
  const value = level ? (level.saved ? level.id : level.name) : null
  return classifyEntry(findings, view.ref, 'level', value, newId, view.target)
}

/**
 * A view's level list set by hand (PLV8): its level classification holds every level by id, lowest
 * first, whatever its title's range says, so a rename leaves it right (a proposal keeps its id when
 * saved); its value is the lowest, as `placeView` writes it. One level is a list too: on a typical
 * plan, a plain classification at its lowest would keep the title's range.
 */
export function placeViewAtLevels(
  findings: readonly SetFinding[],
  view: LevelView,
  levels: readonly Pick<ListedLevel, 'id' | 'name' | 'saved' | 'order'>[],
  newId?: () => string,
): FindingsChange {
  const sorted = [...levels].sort((a, b) => a.order - b.order)
  const lowest = sorted[0]
  if (!lowest) return { refusal: 'A view needs a level. Choose one, or use From the drawing.' }
  return classifyEntry(
    findings,
    view.ref,
    'level',
    lowest.saved ? lowest.id : lowest.name,
    newId,
    view.target,
    sorted.map((level) => level.id),
  )
}

/** A level's names in one line ("LEVEL 2 · L2, SECOND FLOOR"). */
export const levelLabel = (level: Pick<ListedLevel, 'name' | 'aliases'>): string =>
  level.aliases.length ? `${level.name} · ${level.aliases.join(', ')}` : level.name

/**
 * Merge into… on the Levels tab's selected levels (LM1, LM4): the levels of `levels` (saved or
 * proposed) merged into `into` (`mergeProjectLevels`, with the list's proposals), its views'
 * classifications naming a merged level's id renamed. One change, so one undo step.
 */
export function mergeLevelRows(
  project: LevelMergeProject & { sheetLinks?: readonly SetSheetLink[] },
  list: LevelList,
  request: { into: string; levels: readonly string[]; now?: Date },
): LevelListChange {
  const change = mergeProjectLevels(project, {
    ...request,
    list: list.levels.map((level) => ({ ...level, saved: !!level.saved })),
  })
  if ('refusal' in change) return change
  return {
    levels: change.levels,
    findings: change.findings,
    sheetLinks: [...(project.sheetLinks ?? [])],
    confirmed: { levels: change.levelNames.length + 1, views: change.moved, links: 0 },
    dismissedLevelMerges: change.dismissedLevelMerges as [string, string][],
    merge: {
      into: change.into,
      levelNames: change.levelNames,
      moved: change.moved,
      conflicts: change.conflicts,
    },
  }
}

/** The list's levels as merge suggestions read them (LM3): their views per discipline. */
export function listSuggestionLevels(list: LevelList): SuggestionLevel[] {
  return list.levels.map((level) => {
    const disciplines: Partial<Record<string, number>> = {}
    for (const view of level.views) {
      const discipline = view.discipline ?? 'other'
      disciplines[discipline] = (disciplines[discipline] ?? 0) + 1
    }
    return {
      id: level.id,
      name: level.name,
      aliases: level.aliases,
      elevations: level.elevations,
      disciplines,
    }
  })
}

/**
 * The level the newest drawings name among `ids` of the list (LM1): by its views' pages
 * (`newestLevelId`); a tie keeps the confirmed, then the saved, then the first chosen.
 */
export function listNewestLevelId(
  project: RecencyProject,
  list: LevelList,
  ids: readonly string[],
): string | null {
  const rank = (level: ListedLevel) =>
    level.status === 'confirmed' ? 2 : level.status === 'saved' ? 1 : 0
  const chosen = ids
    .flatMap((id) => list.levels.filter((level) => level.id === id))
    .sort((a, b) => rank(b) - rank(a))
  return newestLevelId(
    project,
    chosen.map((level) => ({
      id: level.id,
      pages: level.views.map(({ documentId, pageId }) => ({ documentId, pageId })),
    })),
  )
}
