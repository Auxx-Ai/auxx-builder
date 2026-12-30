/**
 * Resume of an intake from its last checkpoint: the pure parts `runIntake` uses when it is given
 * the checkpoints a run reached before it was cut off (`IntakeResume`), and the stored form of the
 * imported records.
 *
 * - **Records:** a volume's imported records are stored once, with their markup ids, at the
 *   `records` checkpoint (`intakeRecordsBlob`, `ProjectSheetStorage.putIntakeRecords`), so a
 *   resume saves the same markups, never a second import of them with new ids
 *   (`intakeRecordsOf`). The stamps' and images' bytes are in the asset store by then and are not
 *   in the blob.
 * - **Skip if landed:** without the `registered` checkpoint, the register edit may still have
 *   landed (the checkpoint did not). It did when the project names the volume as a member and
 *   every file of the run is a revision in its register (`registerNamesVolume`), unless the
 *   project named the volume already when the run read it (`volumeNamed`, kept in the records
 *   blob): the same bytes taken in before meet both conditions without this run's register.
 * - **Results from the register:** after the register, the file → sheet mapping is read back from
 *   the project (`registeredFiles`), not kept in the journal: the revision whose file is the
 *   group's, under this volume's source. Right even when the register was edited since. A
 *   revision placed before its sheet's current one (issue order, IO13) reads back as `history`, and
 *   its sheet's neighbour work (D4) is worked out again from the register (`landedNeighbours`),
 *   with the issue's name the register gave it (`landedIssueName`, "Issue N" for a blank drop).
 * - **Records saved once:** without the `recordsSaved` checkpoint, a sheet whose stored records
 *   already hold any of the file's imported records is left out (`recordsLanded`): its write
 *   landed before the cut.
 */
import type { ProjectDocument } from '../../persistence/project-document'
import type { ProjectSheet, ProjectSheetRevision } from '../../persistence/project-register'
import type { SheetRecordsContent } from '../../persistence/project-sheet-storage'
import type { NeighbourChange } from '../project/neighbour-changes'
import type { IntakeFile } from './intake'
import type { VolumeRecords } from './records'
import type { VolumeClassification } from './volume'

/**
 * The checkpoints a run reached (D4), handed to `runIntake` to continue from them. Absent: a run
 * from the start.
 */
export interface IntakeResume {
  /** The volume read: its classification, so it is not sampled again. */
  read?: { classification: VolumeClassification; groups: number }
  /** The imported records as stored at the `records` checkpoint, markup ids and all. */
  records?: VolumeRecords
  /** The project named the volume before this run's register (see the file comment). */
  volumeNamed?: boolean
  /** Group index → its stored sheet file. */
  files?: Readonly<Record<number, { sha256: string; byteLength: number }>>
  registered?: boolean
  recordsSaved?: boolean
}

/** A checkpoint `runIntake` reached, for the caller to keep (the intake journal, D4). */
export type IntakeCheckpoint =
  | {
      step: 'read'
      pageCount: number
      classification: VolumeClassification
      groups: number
    }
  | { step: 'records'; records: VolumeRecords; volumeNamed?: boolean }
  | { step: 'file'; group: number; sha256: string; byteLength: number }
  | { step: 'registered' }
  /** `owed`: the background work the run handed on (D4's `owed`; index and alignment). */
  | { step: 'recordsSaved'; owed: ('index' | 'align')[] }

/** The stored form of `VolumeRecords` (see the file comment): one JSON blob without the assets. */
interface StoredIntakeRecords {
  intakeRecords: 1
  byPage: [number, { markups: unknown[]; groups: unknown[]; calibrations: unknown[] }][]
  setup: VolumeRecords['setup']
  summary: VolumeRecords['summary']
  removed: number
  /** Absent in blobs written before it: read as false. */
  volumeNamed?: true
}

/** `records` as the blob `putIntakeRecords` keeps, with `volumeNamed` (see the file comment). */
export function intakeRecordsBlob(records: VolumeRecords, volumeNamed = false): Blob {
  const stored: StoredIntakeRecords = {
    intakeRecords: 1,
    byPage: [...records.byPage],
    setup: records.setup,
    summary: records.summary,
    removed: records.removed,
    ...(volumeNamed ? { volumeNamed: true as const } : {}),
  }
  return new Blob([JSON.stringify(stored)], { type: 'application/json' })
}

/** The records of a blob `intakeRecordsBlob` made; their assets are in the asset store already. */
export async function intakeRecordsOf(
  blob: Blob,
): Promise<{ records: VolumeRecords; volumeNamed: boolean }> {
  const stored = JSON.parse(await blob.text()) as StoredIntakeRecords
  if (stored?.intakeRecords !== 1 || !Array.isArray(stored.byPage))
    throw new Error('The imported markups of this intake cannot be read.')
  return {
    records: {
      byPage: new Map(stored.byPage) as VolumeRecords['byPage'],
      assets: [],
      setup: stored.setup,
      summary: stored.summary,
      removed: stored.removed,
    },
    volumeNamed: stored.volumeNamed === true,
  }
}

/** Each revision of the register by its file's SHA-256, with its sheet. */
function revisionsByFile(project: ProjectDocument) {
  const by = new Map<string, { sheet: ProjectSheet; revision: ProjectSheetRevision }>()
  for (const sheet of project.sheets ?? [])
    for (const revision of sheet.revisions)
      if (revision.sha256 && !by.has(revision.sha256)) by.set(revision.sha256, { sheet, revision })
  return by
}

/**
 * Whether the register edit of the volume `volumeId` with the files `sha256s` landed: the project
 * names the volume as a member and every file as a revision (see the file comment).
 */
export function registerNamesVolume(
  project: ProjectDocument,
  volumeId: string,
  sha256s: readonly string[],
): boolean {
  if (!project.members.some((member) => member.documentId === volumeId)) return false
  const by = revisionsByFile(project)
  return sha256s.every((sha256) => by.has(sha256))
}

/**
 * The run's files as the register holds them (see the file comment), in group order: a revision
 * under the volume `volumeId` is this intake's: `added` when it is its sheet's only one, `revised`
 * when it is the sheet's current (last) one, `history` when the issue's place put it before the
 * current one (issue order, IO13); a revision of the same file under another volume was current
 * before (`unchanged`); a file the register no longer names has no result.
 */
export function registeredFiles(
  project: ProjectDocument,
  volumeId: string,
  kind: VolumeClassification['kind'],
  files: Readonly<Record<number, { sha256: string; byteLength: number }>>,
  groups: number,
): IntakeFile[] {
  const by = revisionsByFile(project)
  const out: IntakeFile[] = []
  for (let group = 0; group < groups; group++) {
    const file = files[group]
    if (!file) continue
    const held = by.get(file.sha256)
    const own = held?.revision.source?.documentId === volumeId
    const sourceIndexes =
      kind === 'drawings' ? [group] : own ? [...held!.revision.source!.sourceIndexes] : []
    out.push({
      sha256: file.sha256,
      kind: kind === 'drawings' ? 'drawing' : 'spec',
      number: held?.sheet.number ?? null,
      title: held?.sheet.title ?? null,
      sourceIndexes,
      byteLength: file.byteLength,
      markups: 0,
      numberFrom: null,
      result: held
        ? {
            sha256: file.sha256,
            sheetId: held.sheet.id,
            action: !own
              ? 'unchanged'
              : held.sheet.revisions.length === 1
                ? 'added'
                : held.sheet.revisions.at(-1) === held.revision
                  ? 'revised'
                  : 'history',
            documentId: held.revision.documentId,
            pageId: held.revision.pageId,
          }
        : null,
    })
  }
  return out
}

/**
 * The neighbour changes of the run's `history` results (`files` as `registeredFiles` read them), as
 * the register edit made them (`applyIntake`'s `neighbours`, D3): per sheet, each history revision
 * on the revision now before it, and the revision after it on the history revision. The current
 * revision did not change. The alignment queue's neighbour work skips what is aligned already.
 */
export function landedNeighbours(
  project: ProjectDocument,
  files: readonly IntakeFile[],
): NeighbourChange[] {
  const history = new Set(
    files.flatMap((file) => (file.result?.action === 'history' ? [file.result.pageId] : [])),
  )
  const changes: NeighbourChange[] = []
  for (const sheet of project.sheets ?? []) {
    const revisions: NeighbourChange['revisions'] = []
    const listed = new Set<string>()
    const ref = (at: number) =>
      at >= 0 && at < sheet.revisions.length
        ? { documentId: sheet.revisions[at]!.documentId, pageId: sheet.revisions[at]!.pageId }
        : null
    sheet.revisions.forEach((revision, at) => {
      if (!history.has(revision.pageId)) return
      for (const [index, added] of [
        [at, true],
        [at + 1, false],
      ] as const) {
        const own = ref(index)
        if (!own || listed.has(own.pageId)) continue
        listed.add(own.pageId)
        revisions.push({
          revision: own,
          oldBefore: added ? null : ref(at - 1),
          newBefore: ref(index - 1),
          added,
        })
      }
    })
    if (revisions.length) changes.push({ sheetId: sheet.id, revisions, current: false })
  }
  return changes
}

/**
 * The name of the issue the run's new revisions name in the register (a blank drop's "Issue N");
 * null when none of `files` is a new revision.
 */
export function landedIssueName(
  project: ProjectDocument,
  files: readonly IntakeFile[],
): string | null {
  const by = revisionsByFile(project)
  for (const file of files) {
    const action = file.result?.action
    if (action !== 'added' && action !== 'revised' && action !== 'history') continue
    const issueId = by.get(file.sha256)?.revision.issueId
    const issue = project.issues?.find((each) => each.id === issueId)
    if (issue) return issue.name
  }
  return null
}

interface RecordLike {
  id?: unknown
  pageId?: unknown
  imported?: { annotationRef?: unknown; nm?: unknown } | null
}

/**
 * Whether the stored records `before` of a sheet already hold any of a file's imported records
 * `content`: one of its markup, group or calibration ids, or an imported markup of the same
 * annotation (its reference and `/NM`) on the same page, which covers the volume dropped and taken
 * in once already. A sheet's records are written in one step, so one held means all landed.
 */
export function recordsLanded(
  before: {
    markups: readonly unknown[]
    groups: readonly unknown[]
    calibrations: readonly unknown[]
  },
  content: Pick<SheetRecordsContent, 'markups' | 'groups' | 'calibrations'>,
): boolean {
  const ids = new Set<unknown>()
  const annotations = new Set<string>()
  const annotationOf = (record: RecordLike) =>
    typeof record.imported?.nm === 'string'
      ? `${String(record.pageId)}\n${String(record.imported.annotationRef)}\n${record.imported.nm}`
      : null
  for (const list of [before.markups, before.groups, before.calibrations])
    for (const record of list as RecordLike[]) ids.add(record.id)
  for (const markup of before.markups as RecordLike[]) {
    const key = annotationOf(markup)
    if (key) annotations.add(key)
  }
  const held = (record: RecordLike) => {
    if (ids.has(record.id)) return true
    const key = annotationOf(record)
    return !!key && annotations.has(key)
  }
  return [content.markups, content.groups, content.calibrations].some((list) =>
    (list as RecordLike[]).some(held),
  )
}
