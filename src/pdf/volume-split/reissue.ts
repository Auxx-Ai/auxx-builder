/**
 * Issues of the project's drawings: recognising a PDF added to the project as an issue of drawings
 * it already has, whether it re-issues a whole volume or brings a few revised sheets (a bulletin,
 * ASI, addendum). Pure: no library, no files. Since `SG-21` an issue is taken in by project intake
 * as sheet files; recognition still offers a volume split (`intake.ts`) and preselects Bring in
 * issue's files (`issue-choice.ts`).
 *
 * - **Split families** (`splitFamilies`): the project's split sources (`role: 'source'`) linked by
 *   `supersededBy` (a full re-issue names the source it replaced, VS19), then those whose file names
 *   are the same once a revision suffix is taken off ("Vol 2", "Vol 2 Rev B"), are one family; its
 *   split files are every member whose `splitFrom` names one of them. The family's current source
 *   is the one no other source of the family supersedes (the first in project order on a tie).
 * - **Recognition** (`recognizeIssue`, VS14): at least `PDF_VOLUME_SPLIT.reissueShare` of the new
 *   PDF's numbered drawing sheets (and at least `reissueMinSheets`, 1) are sheet numbers of the
 *   project's visible drawings, split or not; each such page goes to the member that has the
 *   sheet, so one issue may span several members. Otherwise its file name is a split source's with
 *   a revision suffix ("Vol 2 Rev B", "Vol 2_R2", "Vol 2 (Addendum 1)"): a full re-issue of it.
 * - **Full or partial** (VS15): a full re-issue covers at least `fullReissueShare` of one split
 *   volume's sheets (then it becomes the volume's new source, as `VS-4` did) or of one other
 *   member's sheets (then it is just slipped into it). Anything less is a partial issue: slipped
 *   in, never a source.
 */
import { PDF_VOLUME_SPLIT } from '../../config/pdf-policy'
import {
  isHiddenMember,
  isSourceMember,
  type ProjectDocument,
  type ProjectMember,
  projectMemberKind,
  visibleMembers,
} from '../../persistence/project-document'
import { volumeKeyOf } from './detect'

/** A revision suffix at the end of a file name ("Rev B", "R2", "_rev3", "(Addendum 1)"). */
const REVISION_SUFFIX =
  /(?:(?:[\s_.\-–—]+\(?|\()\s*(?:rev(?:ision)?\.?\s*(?:\d+[a-z]?|[a-z])(?![a-z])|r\d+|addendum(?:\s*(?:no\.?\s*)?\d+)?|add\.?\s*\d+|re-?issued?)\s*\)?)+$/i

/** A file name without ".pdf" and its revision suffix, as names compare: "vol 2". */
export function revisionBaseName(fileName: string): { base: string; revised: boolean } {
  const name = fileName
    .replace(/\.pdf$/i, '')
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
  const base = name.replace(REVISION_SUFFIX, '').trim()
  return { base: (base || name).toLowerCase(), revised: !!base && base !== name }
}

/** "Bulletin 3": an issue's default name, its file name without the extension (VS16). */
export const issueNameOf = (fileName: string): string =>
  fileName.replace(/\.pdf$/i, '').trim() || 'Issue'

/** A split family: its sources (current first) and split files, in project order. */
export interface SplitFamily {
  sourceIds: string[]
  memberIds: string[]
}

/** The project's split families (see the file comment). */
export function splitFamilies(project: Pick<ProjectDocument, 'members'>): SplitFamily[] {
  const sources = project.members.filter(isSourceMember)
  const parent = new Map(sources.map((source) => [source.documentId, source.documentId]))
  const find = (id: string): string => {
    let root = id
    while (parent.get(root) !== root) root = parent.get(root)!
    return root
  }
  const join = (a: string, b: string) => {
    const [ra, rb] = [find(a), find(b)]
    if (ra !== rb) parent.set(rb, ra)
  }
  // `supersededBy` chains first (VS19), then names.
  for (const source of sources)
    if (source.supersededBy && parent.has(source.supersededBy))
      join(source.supersededBy, source.documentId)
  const byBase = new Map<string, string>()
  for (const source of sources) {
    const base = revisionBaseName(source.fileName).base
    const first = byBase.get(base)
    if (first) join(first, source.documentId)
    else byBase.set(base, source.documentId)
  }
  const groups = new Map<string, ProjectMember[]>()
  for (const source of sources) {
    const root = find(source.documentId)
    const list = groups.get(root)
    if (list) list.push(source)
    else groups.set(root, [source])
  }
  const families: SplitFamily[] = []
  for (const group of groups.values()) {
    const ids = new Set(group.map((source) => source.documentId))
    const superseded = (source: ProjectMember) =>
      !!source.supersededBy && ids.has(source.supersededBy)
    const sourceIds = [
      ...group.filter((source) => !superseded(source)),
      ...group.filter(superseded),
    ].map((source) => source.documentId)
    const memberIds = project.members
      .filter(
        (member) =>
          !isSourceMember(member) && !!member.splitFrom && ids.has(member.splitFrom.documentId),
      )
      .map((member) => member.documentId)
    if (memberIds.length) families.push({ sourceIds, memberIds })
  }
  return families
}

/** A PDF added to the project, as recognition reads it. */
export interface ReissueCandidate {
  documentId: string
  fileName: string
  /** Its pages' sheet numbers (the index's reading, else their own labels); null: none. */
  sheetNumbers: readonly (string | null)[]
}

/** What `recognizeIssue` found (VS14, VS15). */
export interface IssueMatch {
  /** `full`: a re-issue of a whole volume or member; `partial`: a bulletin, ASI, addendum. */
  kind: 'full' | 'partial'
  /** How it was recognised. */
  by: 'sheets' | 'name'
  /** A full re-issue of a split volume: the family's current source (the issue replaces it). */
  sourceId?: string
  /** A full re-issue of a member that is not split: that member. */
  memberId?: string
  /**
   * The members the issue's pages go to, in project order: each member holding one of its sheets,
   * and for a full re-issue of a split volume every split file of it (the slip sheet's targets).
   */
  memberIds: string[]
  /** The issue's numbered drawing sheets (distinct), and how many are sheets of the project. */
  sheets: number
  matched: number
}

const sheetKey = (sheet: string | null | undefined) => sheet?.trim().toLowerCase() || null

/**
 * Whether `sheetNumber` is a drawing's (VS17): a letter designator and a number, not a sketch
 * (SK-). A narrative page, a page without a number, "SK-3" are not.
 */
export function isDrawingSheetNumber(sheetNumber: string | null | undefined): boolean {
  const key = volumeKeyOf(sheetNumber)
  return key !== null && key !== 'sketch'
}

/** A drawing sheet number as recognition compares it (trimmed, lower case); null: none (VS17). */
const drawingKey = (sheet: string | null | undefined) =>
  isDrawingSheetNumber(sheet) ? sheetKey(sheet) : null

/**
 * The project's drawings an issue may go to (VS14): its visible PDF members other than the issue
 * itself and references (another project's documents are not slipped into from here).
 */
export const issueDrawingMembers = (
  project: Pick<ProjectDocument, 'members'>,
  issueId: string,
): ProjectMember[] =>
  visibleMembers(project).filter(
    (member) =>
      projectMemberKind(member) === 'pdf' &&
      member.role !== 'reference' &&
      member.documentId !== issueId,
  )

/**
 * The issue `candidate` is of the project's drawings (see the file comment), or null.
 * `memberSheets(documentId)` gives a member's sheet numbers (undefined: not read).
 */
export function recognizeIssue(
  project: Pick<ProjectDocument, 'members'>,
  candidate: ReissueCandidate,
  memberSheets: (documentId: string) => readonly (string | null)[] | undefined,
): IssueMatch | null {
  const self = project.members.find((member) => member.documentId === candidate.documentId)
  if (self && (isHiddenMember(self) || self.role === 'reference')) return null
  const families = splitFamilies(project).filter(
    (family) =>
      !family.sourceIds.includes(candidate.documentId) &&
      !family.memberIds.includes(candidate.documentId),
  )
  const members = issueDrawingMembers(project, candidate.documentId)
  const order = new Map(project.members.map((member, index) => [member.documentId, index]))
  const sheetsOf = new Map<string, Set<string>>()
  const owner = new Map<string, string>()
  for (const member of members) {
    const keys = new Set(
      (memberSheets(member.documentId) ?? []).flatMap((sheet) => drawingKey(sheet) ?? []),
    )
    sheetsOf.set(member.documentId, keys)
    for (const key of keys) if (!owner.has(key)) owner.set(key, member.documentId)
  }
  const wanted = new Set(candidate.sheetNumbers.flatMap((sheet) => drawingKey(sheet) ?? []))
  const matched = [...wanted].filter((key) => owner.has(key))
  const result = (
    kind: IssueMatch['kind'],
    by: IssueMatch['by'],
    extra: Pick<IssueMatch, 'sourceId' | 'memberId'>,
    also: readonly string[],
  ): IssueMatch => ({
    kind,
    by,
    ...extra,
    memberIds: [...new Set([...matched.map((key) => owner.get(key)!), ...also])].sort(
      (a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0),
    ),
    sheets: wanted.size,
    matched: matched.length,
  })

  if (
    wanted.size > 0 &&
    matched.length >= PDF_VOLUME_SPLIT.reissueMinSheets &&
    matched.length / wanted.size >= PDF_VOLUME_SPLIT.reissueShare
  ) {
    const cover = (keys: ReadonlySet<string>) =>
      keys.size ? [...keys].filter((key) => wanted.has(key)).length / keys.size : 0
    type Full = { extra: Pick<IssueMatch, 'sourceId' | 'memberId'>; ids: string[]; share: number }
    let full: Full | null = null
    for (const family of families) {
      const keys = new Set(family.memberIds.flatMap((id) => [...(sheetsOf.get(id) ?? [])]))
      const share = cover(keys)
      if (share >= PDF_VOLUME_SPLIT.fullReissueShare && share > (full?.share ?? 0))
        full = { extra: { sourceId: family.sourceIds[0]! }, ids: family.memberIds, share }
    }
    const splitFiles = new Set(splitFamilies(project).flatMap((family) => family.memberIds))
    for (const member of members) {
      if (splitFiles.has(member.documentId)) continue
      const share = cover(sheetsOf.get(member.documentId) ?? new Set())
      if (share >= PDF_VOLUME_SPLIT.fullReissueShare && share > (full?.share ?? 0))
        full = { extra: { memberId: member.documentId }, ids: [member.documentId], share }
    }
    return full
      ? result('full', 'sheets', full.extra, full.ids)
      : result('partial', 'sheets', {}, [])
  }

  const name = revisionBaseName(candidate.fileName)
  const fullName = candidate.fileName
    .replace(/\.pdf$/i, '')
    .trim()
    .toLowerCase()
  for (const family of families) {
    const sources = project.members.filter((member) => family.sourceIds.includes(member.documentId))
    if (
      sources.some(
        (source) =>
          revisionBaseName(source.fileName).base === name.base &&
          source.fileName
            .replace(/\.pdf$/i, '')
            .trim()
            .toLowerCase() !== fullName,
      )
    )
      return result('full', 'name', { sourceId: family.sourceIds[0]! }, family.memberIds)
  }
  return null
}
