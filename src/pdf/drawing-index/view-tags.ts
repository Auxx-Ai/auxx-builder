/**
 * View tags across a set: for every sheet and view of the indexes, the tags the Drawing index, Find
 * linked sheets and later the level list and navigation read, each the drawing's reading with the
 * classification over it:
 *
 * - **discipline** (on the one list, `SET_DISCIPLINES`): the register sheet's (`ProjectSheet.
 *   discipline`), else the member's, else the sheet number's (`IndexedSheet.discipline`); a view
 *   has its sheet's.
 * - **level:** the one its title names (`IndexedView.level`); from `LG-2` also the project level
 *   that names (`levelId`: the classification's level id, else the level a name or alias of which
 *   the text is, `levelOfName`; a foundation plan naming none is the lowest level, LG4), when the
 *   level list is given.
 * - **aspect:** read from the view's title with the aspect list in force (`./aspects.ts`), else
 *   from its sheet's title; `general` when neither names one. Plans only.
 * - **coverage:** what its page says (`IndexedView.coverage`: its title, a key plan beside it),
 *   else its grid range against the level's (the gridlines the level's plan views of its
 *   discipline name together: a view naming under `PARTIAL_SHARE` of them, missing two or more, is
 *   partial, the others overall), else a match line across it (partial), else overall for the only
 *   plan of its level; unknown (null) otherwise. Plans only.
 *
 * **Keyed by the register sheet** ("Projects in this design"): a classification applies to an
 * entry it was recorded on, or to the entry of the same kind and view number on any revision of
 * the same register sheet (`classificationApplies`); the last recorded wins. The panel writes new
 * classifications with the sheet's key (`sheetKey`), so a new revision in another PDF inherits
 * them; findings recorded before `LG-1` keep applying by their entry. Pure.
 */
import type { PdfBox } from '../../integrations/pdf'
import { type ProjectSheet, sheetOfPage } from '../../persistence/project-register'
import { type LevelShift, levelOfIssueName, levelShiftReader } from '../../persistence/level-shifts'
import { levelKey, type ProjectLevel } from '../../persistence/project-levels'
import type { SetDiscipline } from '../../persistence/set-disciplines'
import {
  type ClassificationField,
  type ClassificationFinding,
  type ClassifiedEntry,
  classificationApplies,
  type FindingBox,
  type FindingSheetKey,
  foldViewNumber,
  type SetFinding,
  type ViewCoverage,
} from '../../persistence/set-findings'
import { type AspectDef, aspectOfTitle, BUILT_IN_ASPECTS, GENERAL_ASPECT } from './aspects'
import type { DocumentIndex, IndexedSheet, IndexedView } from './index-view'
import { rangeLevelNames, viewLevelRangeOf } from './passes'

/** A value with where it comes from: the drawing's reading, or a classification over it. */
export interface TagValue {
  value: string | null
  /** The classification that sets it; null: read from the drawing (or not known). */
  finding: ClassificationFinding | null
  /** The drawing's own reading (setting it again removes the classification), or null. */
  read: string | null
}

/** A sheet's tags. */
export interface SheetTags {
  discipline: TagValue
  /** The register sheet a classification of it is kept against, or null (no register sheet). */
  sheetKey: FindingSheetKey | null
}

/** A view's tags (see the file comment). */
export interface ViewTags {
  /** Its sheet's discipline (as classified). */
  discipline: string | null
  /** The level text (a classification naming a project level's id reads as its name). */
  level: TagValue
  /** The project level it is at, or null (none named, or no level list given). */
  levelId: string | null
  /** The level text in the project's frame, when an issue's rule changes it (RL12); else absent. */
  mappedLevel?: string
  /**
   * The range of levels a typical floor's title names (LG19, `viewLevelRangeOf`), `level` being its
   * lowest; null for one level, or when a classification places the view at another level.
   */
  levelRange: { from: string; to: string } | null
  aspect: TagValue
  /** The title words that read the aspect, or null. */
  aspectWord: string | null
  coverage: TagValue
  /** Why the coverage reads as it does ("title: AREA A", "a grid range smaller than the level's"). */
  coverageReason: string | null
  /** "1–7 / A–F", or null. */
  gridRange: string | null
  /** The register sheet and view number a classification of it is kept against, or null. */
  sheetKey: FindingSheetKey | null
}

/** What the tags are read with besides the indexes. */
export interface ViewTagContext {
  findings?: readonly SetFinding[]
  /** The project's drawing register (`ProjectDocument.sheets`). */
  register?: readonly ProjectSheet[]
  /** The project's members with their disciplines. */
  members?: readonly { documentId: string; discipline?: SetDiscipline }[]
  /** The aspect list in force (`effectiveAspectList`); the built-in one when absent. */
  aspects?: readonly AspectDef[]
  /**
   * The project's level list, lowest first (the saved levels with the proposals,
   * `./level-list.ts`); absent: views get no `levelId`.
   */
  levels?: readonly Pick<ProjectLevel, 'id' | 'name' | 'aliases'>[]
  /** The project's renumbering rules (RL12): each page's level names read through its issue's. */
  levelShifts?: readonly LevelShift[]
}

/** A view naming under this share of its level's gridlines (and missing two) is partial. */
export const PARTIAL_SHARE = 0.8

const PT_PER_MM = 72 / 25.4

const pointsBox = (box: PdfBox): FindingBox => ({
  x: box.minX * PT_PER_MM,
  y: box.minY * PT_PER_MM,
  width: (box.maxX - box.minX) * PT_PER_MM,
  height: (box.maxY - box.minY) * PT_PER_MM,
})

/** A level name folded for comparison: upper case, white space collapsed and trimmed. */
export const foldLevel = (level: string) => level.toUpperCase().replace(/\s+/g, ' ').trim()

/** Whether a view takes an aspect and a coverage: a plan, not a key plan. */
export const isTaggedPlan = (view: IndexedView): boolean =>
  view.kind === 'plan' && view.planType !== 'key'

/**
 * The classifications of a set, looked up by entry and by register sheet (`classificationApplies`):
 * built once for a list of rows. The last recorded of a field that applies wins.
 */
export class TagFindings {
  private readonly order = new Map<ClassificationFinding, number>()
  private readonly byEntry = new Map<string, ClassificationFinding[]>()
  private readonly bySheet = new Map<string, ClassificationFinding[]>()
  constructor(findings: readonly SetFinding[]) {
    findings.forEach((finding, at) => {
      if (finding.kind !== 'classification') return
      this.order.set(finding, at)
      const key = `${finding.entry.documentId}|${finding.entry.entryId}`
      const list = this.byEntry.get(key)
      if (list) list.push(finding)
      else this.byEntry.set(key, [finding])
      if (!finding.sheet) return
      const sheet = this.bySheet.get(finding.sheet.sheetId)
      if (sheet) sheet.push(finding)
      else this.bySheet.set(finding.sheet.sheetId, [finding])
    })
  }
  /** Every classification of `field` that applies to `entry`, in the order recorded. */
  all(entry: ClassifiedEntry, field: ClassificationField): ClassificationFinding[] {
    const found = new Set<ClassificationFinding>()
    const consider = (list: readonly ClassificationFinding[] | undefined) => {
      for (const finding of list ?? [])
        if (finding.field === field && classificationApplies(finding, entry)) found.add(finding)
    }
    consider(this.byEntry.get(`${entry.documentId}|${entry.entryId}`))
    if (entry.sheet) consider(this.bySheet.get(entry.sheet.sheetId))
    return [...found].sort((a, b) => (this.order.get(a) ?? 0) - (this.order.get(b) ?? 0))
  }
  /** The classification of `field` that applies to `entry` (the last recorded), or null. */
  of(entry: ClassifiedEntry, field: ClassificationField): ClassificationFinding | null {
    return this.all(entry, field).at(-1) ?? null
  }
}

const tag = (read: string | null, finding: ClassificationFinding | null): TagValue => ({
  value: finding?.value ?? read,
  finding,
  read,
})

/** The register sheet key of a page's sheet, or null. */
export function sheetKeyOf(
  register: readonly ProjectSheet[] | undefined,
  documentId: string,
  pageId: string,
): FindingSheetKey | null {
  const found = sheetOfPage(register, documentId, pageId)
  return found ? { sheetId: found.sheet.id } : null
}

/** A view's register key: its sheet's, with its folded number (none: matched by its box). */
export const viewKeyOf = (
  sheetKey: FindingSheetKey | null,
  view: Pick<IndexedView, 'number'>,
): FindingSheetKey | null =>
  sheetKey
    ? { ...sheetKey, ...(view.number?.trim() ? { view: foldViewNumber(view.number) } : {}) }
    : null

/** A view as a classification target. */
export const viewTarget = (
  documentId: string,
  view: Pick<IndexedView, 'entryId' | 'number' | 'boxMm'>,
  sheetKey: FindingSheetKey | null,
): ClassifiedEntry => ({
  documentId,
  entryId: view.entryId,
  sheet: viewKeyOf(sheetKey, view),
  box: pointsBox(view.boxMm),
})

const titleRanges = new Map<string, { from: string; to: string } | null>()
/** `viewLevelRangeOf`, each title read once. */
function levelRangeOfTitle(title: string | null): { from: string; to: string } | null {
  const text = title ?? ''
  let range = titleRanges.get(text)
  if (range === undefined) {
    range = viewLevelRangeOf(title)
    if (titleRanges.size >= 50_000) titleRanges.clear()
    titleRanges.set(text, range)
  }
  return range
}

/** The tags of every sheet and view of a set's indexes (`readViewTags`). */
export interface ViewTagIndex {
  sheet(documentId: string, sheetEntryId: string): SheetTags | undefined
  view(documentId: string, viewEntryId: string): ViewTags | undefined
}

/** The tags of the sheets and views of `indexes` (see the file comment). */
export function readViewTags(
  indexes: readonly DocumentIndex[],
  context: ViewTagContext = {},
): ViewTagIndex {
  const found = new TagFindings(context.findings ?? [])
  const aspects = context.aspects ?? BUILT_IN_ASPECTS
  const memberDiscipline = new Map(
    (context.members ?? []).flatMap((member) =>
      member.discipline ? [[member.documentId, member.discipline] as const] : [],
    ),
  )
  const sheets = new Map<string, SheetTags>()
  const views = new Map<string, ViewTags>()
  /** The plan views of each discipline and level, for the grid ranges. */
  const groups = new Map<string, { view: IndexedView; tags: ViewTags }[]>()
  const seen = new Set<string>()
  const shifted = levelShiftReader(context.levelShifts, context.register)
  // By id, the first of an id, as a search of the register finds it.
  const registerById = new Map<string, ProjectSheet>()
  for (const sheet of context.register ?? [])
    if (!registerById.has(sheet.id)) registerById.set(sheet.id, sheet)
  /** The level a text names on an issue's page, asked once: titles repeat across a project's views. */
  const named = new Map<string, Pick<ProjectLevel, 'id' | 'name' | 'aliases'> | null>()
  const levelNamed = (
    levels: NonNullable<ViewTagContext['levels']>,
    text: string | null,
    issueId: string | null | undefined,
  ) => {
    const id = `${issueId ?? ''}\u0000${text ?? ''}`
    let level = named.get(id)
    if (level === undefined) {
      level = levelOfIssueName(levels, context.levelShifts, issueId, text)
      named.set(id, level)
    }
    return level
  }
  for (const index of indexes) {
    // The first index of a document answers, as the panel's rows read it.
    if (seen.has(index.documentId)) continue
    seen.add(index.documentId)
    for (const sheet of index.sheets ?? []) {
      const sheetKey = sheetKeyOf(context.register, index.documentId, sheet.pageId)
      const register = sheetKey ? registerById.get(sheetKey.sheetId) : undefined
      const read =
        register?.discipline ?? memberDiscipline.get(index.documentId) ?? sheet.discipline ?? null
      const sheetTarget: ClassifiedEntry = {
        documentId: index.documentId,
        entryId: sheet.entryId,
        sheet: sheetKey,
      }
      const discipline = tag(read, found.of(sheetTarget, 'discipline'))
      sheets.set(`${index.documentId}|${sheet.entryId}`, { discipline, sheetKey })
      for (const view of sheet.views ?? []) {
        const target = viewTarget(index.documentId, view, sheetKey)
        const plan = isTaggedPlan(view)
        const levelFinding = found.of(target, 'level')
        // A typical floor's range is read from the title here, so an index made before LG19 reads it.
        const range = plan || view.kind === 'rcp' ? levelRangeOfTitle(view.title) : null
        const level = tag(range?.from ?? view.level, levelFinding)
        // A classification is the person's and already names the project's level (RL12); only what
        // the drawing reads goes through its issue's rule.
        const issueId = levelFinding ? null : shifted?.issueOf(index.documentId, sheet.pageId)
        // With its lowest level rejected, a list by hand or a typical floor is at its lowest left.
        const others = levelFinding?.levels ?? (range ? rangeLevelNames(range) : [])
        const namedLevel = context.levels
          ? (levelNamed(context.levels, level.value, issueId) ??
            others.reduce<Pick<ProjectLevel, 'id' | 'name' | 'aliases'> | null>(
              (found, each) => found ?? levelNamed(context.levels as ProjectLevel[], each, issueId),
              null,
            ))
          : null
        const levelId = context.levels
          ? levelIdOf(context.levels, view, level.value, namedLevel)
          : null
        const mapped =
          level.value && !levelFinding && shifted?.name(index.documentId, sheet.pageId, level.value)
        // A classification naming a level by its id reads as the level's name.
        if (levelFinding && levelId === levelFinding.value)
          level.value = context.levels?.find((each) => each.id === levelId)?.name ?? level.value
        const levelRange =
          range && level.value && levelKey(level.value) === levelKey(range.from) ? range : null
        const titleAspect = plan ? aspectOfTitle(view.title, aspects) : null
        const sheetAspect =
          titleAspect && titleAspect.aspect === GENERAL_ASPECT
            ? aspectOfTitle(sheet.title, aspects)
            : null
        const aspectRead = sheetAspect?.word ? sheetAspect : titleAspect
        const coverageFinding = found.of(target, 'coverage')
        const strong = view.coverage && !view.coverage.weak ? view.coverage : null
        const tags: ViewTags = {
          discipline: discipline.value,
          level,
          levelId,
          ...(mapped && mapped !== level.value ? { mappedLevel: mapped } : {}),
          levelRange,
          aspect: tag(aspectRead?.aspect ?? null, plan ? found.of(target, 'aspect') : null),
          aspectWord: aspectRead?.word ?? null,
          coverage: tag(plan ? (strong?.coverage ?? null) : null, plan ? coverageFinding : null),
          coverageReason: plan && strong ? strong.reason : null,
          gridRange: view.grids?.range ?? null,
          sheetKey: target.sheet ?? null,
        }
        views.set(`${index.documentId}|${view.entryId}`, tags)
        if (plan && level.value) {
          // Under a rule, one issue's L14 and another's are different floors, so the names won't do.
          const named = shifted && levelId ? levelId : foldLevel(tags.mappedLevel ?? level.value)
          const key = `${discipline.value ?? ''}|${named}`
          const group = groups.get(key)
          if (group) group.push({ view, tags })
          else groups.set(key, [{ view, tags }])
        }
      }
    }
  }
  // Coverage from the level's grid range, then a match line, then the only plan of its level.
  for (const group of groups.values()) {
    const union = new Set(group.flatMap(({ view }) => view.grids?.names ?? []))
    for (const { view, tags } of group) {
      if (tags.coverage.read) continue
      let read: ViewCoverage | null = null
      let reason: string | null = null
      const names = new Set(view.grids?.names ?? [])
      if (names.size && union.size) {
        const missing = [...union].filter((name) => !names.has(name)).length
        if (names.size < union.size * PARTIAL_SHARE && missing >= 2) {
          read = 'partial'
          reason = 'a grid range smaller than the level’s'
        } else if (group.length > 1) {
          read = 'overall'
          reason = 'the level’s grid range'
        }
      }
      if (!read && view.coverage?.weak) {
        read = view.coverage.coverage
        reason = view.coverage.reason
      }
      if (!read && group.length === 1) {
        read = 'overall'
        reason = 'the only plan of its level'
      }
      tags.coverage = tag(read, tags.coverage.finding)
      tags.coverageReason = read ? reason : null
    }
  }
  return {
    sheet: (documentId, entryId) => sheets.get(`${documentId}|${entryId}`),
    view: (documentId, entryId) => views.get(`${documentId}|${entryId}`),
  }
}

/**
 * The project level a view is at: the level `text` names (`levelOfName`), else for a foundation
 * plan (or one naming the foundation) that names no level of the list, the lowest (LG4); null
 * otherwise.
 */
function levelIdOf(
  levels: readonly Pick<ProjectLevel, 'id' | 'name' | 'aliases'>[],
  view: IndexedView,
  text: string | null,
  named: Pick<ProjectLevel, 'id'> | null,
): string | null {
  if (named) return named.id
  const foundation = view.planType === 'foundation' || (!!text && levelKey(text) === 'FOUNDATION')
  return foundation ? (levels[0]?.id ?? null) : null
}

/** The register key of a sheet entry, for a classification of it (see `SheetTags.sheetKey`). */
export const sheetTargetOf = (
  documentId: string,
  sheet: Pick<IndexedSheet, 'entryId'>,
  sheetKey: FindingSheetKey | null,
): ClassifiedEntry => ({ documentId, entryId: sheet.entryId, sheet: sheetKey })
