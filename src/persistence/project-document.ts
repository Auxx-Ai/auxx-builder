/**
 * The saved shape of a project (until project schema 9 a Set, PDF-5 plan). Project schema 9
 * continues set schema 8: `kind: 'project'` and `projectSchemaVersion` replace `kind: 'set'` and
 * `setSchemaVersion`; a member may be a reference (`role: 'reference'`, P1: held by this project
 * but homed in another; absent: this project is its home); the project may hold `info` (P5). Sets
 * and projects older than `PROJECT_BASELINE_SCHEMA` are refused; the notes below say what each
 * version added.
 *
 * Project schema 10: the project settings documents inherit. `info` held a `team` (a list of names)
 * until project schema 29 made it the project's `team` rows (`src/project-records/team.ts`); the
 * project may name its cost books (`costBookIds`) and a markup template of one of them
 * (`markupTemplate`), which an estimate homed in the project uses when it names no book of its own;
 * and it may hold a takeoff setup (`takeoff`) in the shape of a PDF template's sections
 * (`conditions`: folders, condition families included, and conditions without the Default ones;
 * `zoneSets`: category and zone sets without zones; `takeoffSummary`, `markupsList` and `statuses`:
 * the Summary setup and views, the Markups List columns and the statuses every member PDF mirrors,
 * filters staying each PDF's) plus the member PDFs' style overrides of project conditions
 * (`styleOverrides`, by PDF document id, then condition id). Here only the envelope of `takeoff` is
 * checked; the PDF app validates its sections with a PDF's own validators
 * (`src/pdf/project/takeoff-setup.ts`) before every save, as for a template. A schema 9 project has
 * none of them, so it upgrades by its version only.
 *
 * Before project schema 9 (Set schemas 1–8): named, ordered list of member documents (PDFs,
 * designs, estimates), findings, sheetLinks, folders, and form values. Historic details live in
 * git history and `docs/plans/foundation/schema-upgrades.md`.
 *
 * Set schema 4 (`FA-j`): the set holds **form values** shared by its members, `formValues`, by
 * field name (the shape of a PDF document's `records.formValues`: text, true or false, a list of
 * texts, or a radio choice), present only with at least one. A member's field with Value from: Set
 * shows and writes the set's value. A schema 3 set has none, so it upgrades by its version only.
 *
 * Set schema 5 (agent documents plan; owner decision 6 of October 15): a member may carry
 * `discipline` (`set-disciplines.ts`: Architectural, Structural, Civil, Mechanical, Electrical,
 * Plumbing, Fire protection, Landscape, Other), guessed from a PDF's sheet numbers when it is added
 * and correctable in the Set panel. A schema 4 set upgrades by its version only.
 *
 * Set schema 6 (drawing index improvements): a sheet link may tie a sheet to another sheet (`kind:
 * 'sheet'`, `SetSheetToSheetLink`: the halves of a floor and its overall plan) instead of to a
 * design level. A schema 5 set has none, so it upgrades by its version only.
 *
 * Set schema 7 (takeoff guides): the set may hold its drawing `phase` (`src/guides/phase.ts`: SD,
 * DD, CD50, CD80, CD100, IFC, Addendum; absent: unset), a member its own `phase` where it differs
 * (an addendum in a 100% CD set), and the takeoff's `guides` state (`src/guides/project-state.ts`:
 * the project layers and the checklist, present only when not empty). A schema 6 set has none of
 * them, so it upgrades by its version only.
 *
 * Set schema 8 (detail boards): a member may be a detail board (`kind: 'board'`,
 * `src/board/document.ts`), opened in the PDF app as a tab. A schema 7 set has none, so it upgrades
 * by its version only.
 *
 * Project schema 11: the drawing register `sheets` and the project's `issues` (with their Compare
 * results and What changed resolutions), both in `project-register.ts` and present only with at
 * least one. A schema 10 project has neither, so it upgrades by its version only.
 *
 * Project schema 12 (region symbols): the project may hold its edge rules for slab region detection
 * and Fill area, `regionEdges` (`set-region-edges.ts`: lines ignored as not edges, on a page or
 * project-wide, and the annotation layer names), present only when not empty. A schema 11 project
 * has none, so it upgrades by its version only.
 *
 * Project schema 13 (project routes and motion): the project's `info` may hold its `location`,
 * `projectType` and `measures` (`{ name, value, unit }`, the shape of an estimate's measures, each
 * name once). An estimate homed in the project mirrors them with the project's name, client,
 * address and bid date. A schema 12 project has none, so it upgrades by its version only.
 *
 * Project schema 14 (project home and shared records): the project's Home records, in
 * `src/project-records` (read by the Estimator too): `status` (absent: derived, `deriveStatus`),
 * `scope` (the scope items every bid shows), `notes`, `contacts`, `files` and the `job` a won bid
 * became (the shape of an estimate's `job`, moved here), each list present only with at least one.
 * A schema 13 project has none of them, so it upgrades by its version only.
 *
 * Project schema 15 (contacts are the organization's): `contacts` are picks of the Company
 * directory (`ProjectContactPick`: `{ id, companyId, personIds?, role }`, the role the pick's). The
 * directory is another library document, which a project's upgrade cannot write, so a schema 14
 * project's contacts are read into `legacyContacts` (their schema 14 shape) and
 * `migrateProjectContacts` (`project-contacts.ts`) later moves them into the directory as picks
 * with the same ids (an estimate's `info.bidTo` keeps naming them). Each list present only with at
 * least one; an id once across both.
 *
 * Project schema 16 (levels and grids): a classification finding may name a view's `aspect` or
 * `coverage`, and may be kept against the drawing register's sheet and the view's number (`sheet`,
 * `set-findings.ts`), so a sheet's new revision inherits its view tags; a view's `level` may name a
 * project level by its id; a `fit` finding keeps a view's fit to the project grid. The project may
 * hold its level list (`levels`), its project grid (`grid`) and its areas (`areas`), all in
 * `project-levels.ts` and present only when not empty. A schema 15 project has none of them, so it
 * upgrades by its version only.
 *
 * Project schema 17 (units and boards): the project's display units (`units`, `'mm'` or `'in'`;
 * absent reads as mm), which its boards and the PDF app read inside the project, and the settings a
 * new board of the project starts with (`boardDefaults`: `revisions` and `connectorStyle`, copied
 * into the board's own `BoardSettings` when it is made, Q4). A schema 16 project has neither, so it
 * upgrades by its version only.
 *
 * Project schema 18: the levels rejected from the drawing index's proposals (`rejectedLevels`,
 * `project-levels.ts`: an id, a name and its aliases), whose names are not proposed again. A schema
 * 17 project has none, so it upgrades by its version only.
 *
 * Project schema 19 (split drawing volumes): a member's `discipline` is one of the full UDS list
 * (`set-disciplines.ts`: General, Life safety, …, Operations, Other); a mixed PDF may save all its
 * disciplines (`disciplines`); a volume split into files is kept as a `role: 'source'` member, left
 * out of every visible list (`visibleMembers`), and each split file names it in `splitFrom` (`{
 * documentId, sourceIndexes }`). Issues and bulletins: an issue PDF slipped into the drawings is
 * kept as a `role: 'issue'` member, hidden like a source, and a split source a full re-issue
 * replaced names it in `supersededBy`. A schema 18 project has none of them, so it upgrades by its
 * version only.
 *
 * Project schema 20 (merged levels): a level may keep the levels merged into it
 * (`ProjectLevel.mergedFrom`, `project-levels.ts`: each as it was, with what the merge added and
 * moved, so Unmerge restores it), and the project the pairs of levels whose suggestion to merge was
 * dismissed (`dismissedLevelMerges`: two level ids each, sorted). A schema 19 project has neither,
 * so it upgrades by its version only.
 *
 * Project schema 21 (project sheets): a register revision may name its own sheet file
 * (`ProjectSheetRevision. sha256`, `project-register.ts`: the project-owned PDF intake split it
 * into, an asset id the release scan keeps), and the project may keep its setup revision
 * (`setupRevision`, a positive whole number; absent: 0), the counter its per-sheet records compare
 * their own against (`SheetRecords.setupRevision`, `project-sheet-storage.ts`) to know which setup
 * cascades they still need. The sheet records themselves are not in the document: they are stored
 * per sheet beside it. A schema 20 project has neither, so it upgrades by its version only.
 *
 * Project schema 22 (project sheets intake): a register sheet's `kind` (`spec`) and a revision's
 * `source` (`project-register.ts`). A schema 21 project has neither.
 *
 * Project schema 23 (project sheets; `PS-7` wiring): the rest of the setup a PDF document holds,
 * which project sheets share, gets a home beside PJ-4's `takeoff`: `sheetSetup` holds the markup
 * `layers`, the `savedScales`, the `colorPalettes`, the saved `visualSearches` and the
 * `measurementTypes` that are not project conditions (the Default types and other non-takeoff
 * types), each in a PDF document's shape and present only when it differs from a new PDF document's
 * (absent: a new document's). The guide state keeps its home in `guides` (set schema 7). As for
 * `takeoff`, only the envelope is checked here (`projectSheetSetupEnvelopeErrors`); the PDF app
 * validates the content with a PDF's own validators before every save
 * (`src/pdf/store/project-setup.ts`). A schema 22 project has none, so it upgrades by its version
 * only.
 *
 * Project schema 24 (revision alignments): a register revision's `alignment` onto the revision
 * before it (`project-register.ts`). A schema 23 project has none.
 *
 * Project schema 25 (reissued sheets): an issue's Compare result may be marked `reissued` (no
 * change outside the title block). A schema 24 project marks none, so it upgrades by its version
 * only.
 *
 * Project schema 26 (links made by themselves): the project may turn off the links Batch Link's
 * matching makes by itself after intake and after a bulletin (`autoLinks: false`; absent: on). A
 * schema 25 project has no such setting, so it upgrades by its version only.
 *
 * Project schema 27 (the bulletin narrative): an issue may hold its `narrative`
 * (`project-register.ts`: the narrative page found in the received volume and its lines naming
 * register sheets). A schema 26 project has none, so it upgrades by its version only.
 *
 * Project schema 28 (issue order): every register revision names its issue (`issueId` required). A
 * schema 27 project's revisions without one are given one: a sheet's leading ones (the initial set)
 * go to one new issue, "Issue 1", placed first; a later one takes the issue of the revision before
 * it.
 *
 * Project schema 30 (PDF markup types): `sheetSetup.markupTypes`, the named styles of plain markups
 * project sheets share, in a PDF document's shape (`records. markupTypes`) and present only with at
 * least one. A schema 29 project has none.
 *
 * Project schema 31 (project guides): `guides.used`, the workspace guides the project uses (at most
 * one per discipline), and `guideId` on each project layer, both present once the list is resolved.
 * Which guides applied is in other library documents (the guides), which a project's upgrade cannot
 * read or write, so a schema 30 project upgrades by its version only, its list unresolved (read as
 * before, starters included), and `resolveProjectGuides` (`src/guides/project-guides.ts`, through
 * `migrateProjectGuides` in `project-guides-migration.ts`) writes the list when the project is next
 * opened.
 *
 * Project schema 32 (project folders on disk): the project's source records (`sourceFiles`,
 * `project-sources.ts`: a PDF taken in from a bound folder, its path, size, time and SHA-256 and
 * what it became) and its folder hints (`folderHints`, the shape written by `PF-5`), each present
 * only with at least one. A schema 31 project has neither, so it upgrades by its version only.
 *
 * Project schema 34 (takeoff workbook): the workbook templates the project picked
 * (`takeoffTemplates`), one per trade: each a book id and the book's revision last accepted.
 * Present only with at least one. A schema 33 project has none, so it upgrades by its version only.
 * The links back to the book sit on `takeoff`'s folders and sets, in a PDF's shape (PDF schema 65).
 *
 * Project schema 35 (takeoff workbook): `takeoff`'s conditions and the Default conditions of
 * `sheetSetup` hold Depth, Height and Deduct as inputs, and Volume, Wall area and Contact area as
 * formulas (PDF schema 66).
 *
 * Project schema 36 (takeoff workbook): `takeoff.zoneSets` may hold `severalValues` (PDF schema
 * 67). Version only.
 *
 * Project schema 37 (takeoff workbook): `takeoff`'s conditions may hold `hostConditionId` (PDF
 * schema 68). Version only.
 *
 * Project schema 39 (takeoff workbook, WB1; `WB-Z-open`): `takeoffRows` entries may hold `heldReads`,
 * written on what already stands, so a read that reaches it more widely waits in Review rather than
 * moving a saved bid.
 *
 * Project schema 40 (takeoff workbook, WB50; `WB-Z-rows`): the corrections standing are marked again,
 * since a condition's formulas start following them.
 *
 * Project schema 42 (revision links, RL9, RL12): a project may hold `levelShifts` and
 * `levelsNotSame`, and a register sheet `aliases`. Version only.
 *
 * Project schema 43 (takeoff fields; PDF schema 75): `takeoff.zoneSets` becomes `takeoff.fields`,
 * and `takeoff`'s and `sheetSetup`'s conditions hold `fieldDefaults` in place of category defaults,
 * inputs and Formulas; what did not convert is listed in `fieldsUpgradeNote`, shown once.
 *
 * Project schema 58 (PDF schema 89): labels are 18 pt by default; the markup types of `sheetSetup`
 * saved without a label font gain the 10 pt one they gave.
 *
 * Project schema 57 (bug 7; PDF schema 88): a family may hold `drawnAs`. Version only.
 *
 * Project schema 59 (PDF schema 90; 58 before the merge with main): a field of `takeoff` may hold
 * `workItem`. Version only.
 *
 * Project schema 60 (PDF schema 91; 59 before the merge with main): `takeoff`'s and `sheetSetup`'s
 * conditions and `takeoff`'s families carry no pricing; the Extras the old rule read are marked
 * `extra`, and a family keeps its record as `classRecord`.
 *
 * Project schema 55: a rejected level may hold its hand-typed `elevations`. Version only. Project
 * schema 56 (PDF schema 87): `takeoff`'s conditions and families no longer hold `blockoutBelowMm2`.
 *
 * Project schema 52 (PDF schema 84): fields and defaults may hold Rows fields and rows. Version
 * only.
 *
 * Project schema 51 (PDF schema 83): fields and defaults may hold Placement and a negative Offset.
 * Version only.
 *
 * Project schema 50: a project may hold `sheetCollections`, named lists of whole sheets. Version
 * only.
 *
 * Project schema 49: `takeoff.totals`, the project's totals with their show or hide choice. Version
 * only.
 *
 * Project schema 48 (PDF schema 82): a bare number beside a quantity in a field formula gets its
 * unit.
 *
 * Project schema 47 (PDF schema 81): a field may save `canVary`. Version only.
 *
 * Project schema 46 (PDF schema 80): the Volume presets read `[Solid area]`.
 *
 * Project schema 45 (PDF schema 78): `takeoff`'s and `sheetSetup`'s pricings name only their record
 * and Lines by, and what they read is in `fieldDefaults`.
 *
 * Kept in `src/persistence` (not `src/pdf`) because the library validates the whole set and both
 * apps read it: it is stored as its own record in the library's IndexedDB (records schema 5) and
 * in its own `.auxx` (format 3), and the desktop platform reads it, none of which may import
 * `src/pdf`. The PDF app's editing of a set is in `src/pdf/project/`. Pure: no storage, no errors
 * thrown.
 *
 *   { documentId, name, kind: 'project', projectSchemaVersion: 36, revisionId, modifiedAt?, phase?,
 *     info?: { client?, address?, bidDate?, number?, location?, projectType?, measures? },
 *     team?: [{ id, name, email?, userId?, jobRole? }],
 *     costBookIds?: string[], markupTemplate?: { bookId, templateId },
 *     takeoff?: { conditions?, fields?, takeoffSummary?, markupsList?, statuses?,
 *       styleOverrides? }, fieldsUpgradeNote?: string[],
 *     sheetSetup?: { layers?, savedScales?, colorPalettes?, visualSearches?, measurementTypes?,
 *       markupTypes? },
 *     members: [{ documentId, fileName, kind?, role?, discipline?, disciplines?, phase?,
 *       relativePath?, folderId?, splitFrom?: { documentId, sourceIndexes }, supersededBy? }],
 *     folders?: [{ id, name }], findings?: SetFinding[], sheetLinks?: SetSheetLink[],
 *     formValues?: { [fieldName]: SetFormValue }, guides?: TakeoffGuideState,
 *     sheets?: ProjectSheet[], issues?: ProjectIssue[], regionEdges?: SetRegionEdges,
 *     status?, scope?: ProjectScopeItem[], notes?: ProjectNote[], contacts?: ProjectContactPick[],
 *     legacyContacts?: LegacyProjectContact[], files?: ProjectFile[], job?: JobRecord,
 *     levels?: ProjectLevel[], grid?: ProjectGrid, areas?: ProjectArea[], units?: 'mm' | 'in',
 *     boardDefaults?: { revisions: 'ask' | 'follow', connectorStyle: BoardLineStyle },
 *     rejectedLevels?: RejectedLevel[], dismissedLevelMerges?: [string, string][],
 *     setupRevision?: number, autoLinks?: false, autoOcr?: false, sourceFiles?: ProjectSourceFile[],
 *     folderHints?: ProjectFolderHint[], takeoffTemplates?: ProjectTakeoffTemplate[],
 *     takeoffSignOff?: ProjectTakeoffSignOff }
 *
 * `revisionId` is new with every committed change, as a design's or a PDF document's, so Trash,
 * rename and cross-tab conflicts work as for the other kinds. Folders are flat and only group
 * members (`folderId`); the set's order is the order of `members`, the folders' order that of
 * `folders`. `folders` is present only with at least one folder.
 */
import { type BoardLineStyle, boardLineStyleSchema } from '../board/model'
import {
  isNonBlankText,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../model/validation'
import {
  findingsErrors,
  type SetFinding,
  type SetSheetLink,
  sheetLinksErrors,
} from './set-findings'
import { isSetDiscipline, type SetDiscipline } from './set-disciplines'
import {
  type ProjectIssue,
  type ProjectSheet,
  type ProjectSheetCollection,
  projectRegisterErrors,
  projectSheetCollectionsErrors,
} from './project-register'
import { type DrawingPhase, isDrawingPhase } from '../guides/phase'
import {
  compactTakeoffGuideState,
  type TakeoffGuideState,
  takeoffGuideStateErrors,
} from '../guides/project-state'
import { compactRegionEdges, regionEdgesErrors, type SetRegionEdges } from './set-region-edges'
import {
  type ProjectFolderHint,
  type ProjectSourceFile,
  projectFolderHintsErrors,
  projectSourceFilesErrors,
} from './project-sources'
import {
  compactProjectLevels,
  type ProjectArea,
  type ProjectGrid,
  type ProjectLevel,
  projectAreasErrors,
  projectGridErrors,
  projectLevelsErrors,
  projectRejectedLevelsErrors,
  type RejectedLevel,
} from './project-levels'

import type {
  JobRecord,
  LegacyProjectContact,
  ProjectContactPick,
  ProjectFile,
  ProjectNote,
  ProjectScopeItem,
  ProjectStatus,
} from '../project-records/records'
import { type ProjectTeamMember } from '../project-records/team'
import { type ProjectTakeoffRows, projectTakeoffRowsErrors } from '../project-records/takeoff-rows'
import { takeoffTotalsErrors } from '../project-records/takeoff-totals'
import {
  type ProjectTakeoffSignOff,
  projectTakeoffSignOffErrors,
} from '../project-records/takeoff-sign-off'
import {
  type LevelShift,
  type LevelsNotSame,
  levelShiftsErrors,
  levelsNotSameErrors,
} from './level-shifts'
import { levelsFieldInStep } from './project-levels-field'
import { createUpgradeChain, UpgradeRefusal, type UpgradeStep } from '../upgrade-chain/chain'
import {
  jobRecordErrors,
  legacyProjectContactsErrors,
  projectContactsErrors,
  projectFilesErrors,
  projectNotesErrors,
  projectScopeErrors,
  projectStatusErrors,
  projectTeamErrors,
} from '../project-records/validation'

/**
 * The version written. Its history is in Git: on December 2, 2026 the version then written became
 * the oldest one read, and a later saved-format change appends its step to `PROJECT_STEPS`.
 */
export const PROJECT_SCHEMA_VERSION = 61
/** The oldest project schema read (SU13): older projects and sets are refused, unchanged. */
export const PROJECT_BASELINE_SCHEMA = 60

const projectAutoOcrStep = {
  id: 'project-auto-ocr',
  refuses: (document) => (document.autoOcr !== undefined ? ['autoOcr'] : []),
} satisfies UpgradeStep<'project-auto-ocr'>

export const PROJECT_STEPS = [projectAutoOcrStep] as const satisfies readonly UpgradeStep[]

export type ProjectStepId = (typeof PROJECT_STEPS)[number]['id']

/** The project's upgrade chain (SU3); its `current` is `PROJECT_SCHEMA_VERSION`. */
export const PROJECT_CHAIN = createUpgradeChain<ProjectStepId>({
  versionKey: 'projectSchemaVersion',
  baseline: PROJECT_BASELINE_SCHEMA,
  steps: PROJECT_STEPS,
  noun: 'project',
})

const PROJECT_OLDER_MESSAGE =
  'This project was saved by an older version of Auxx that is no longer supported. It has not been changed.'

/**
 * A set-wide form value (FA36), the shape of a PDF document's form value (`src/pdf/model/form.ts`,
 * `PdfFormValue`, which `src/persistence` may not import): text, a checkbox's state, a list box's
 * choices, or a radio choice.
 */
export type SetFormValue = string | boolean | string[] | { radio: string }
/** `formValues` of a set: values by full field name. */
export type SetFormValues = { [fieldName: string]: SetFormValue }

/** What a member is: a PDF document (also when absent), a design, an estimate or a board. */
export type ProjectMemberKind = 'pdf' | 'design' | 'estimate' | 'board'

export interface ProjectMember {
  /** The member document's id in the library (the same id its `.auxx` file carries). */
  documentId: string
  /** The member's file name (a design's name) when it was added (shown while it cannot be found). */
  fileName: string
  /**
   * `design` for a design, `estimate` for an estimate, `board` for a detail board (set schema 8);
   * absent (or `pdf`): a PDF document. Written only for designs, estimates and boards.
   */
  kind?: ProjectMemberKind
  /**
   * The member's discipline (set schema 5, `set-disciplines.ts`); absent: not known. Guessed from a
   * PDF's sheet numbers when it is added, set by the person in the Set panel.
   */
  discipline?: SetDiscipline
  /**
   * The member's own drawing phase (set schema 7, TG3) where it differs from the set's (an
   * addendum in a 100% CD set); absent: the set's (`memberPhase`).
   */
  phase?: DrawingPhase
  /**
   * Desktop: the member's `.auxx` file relative to the set's `.auxx` file, with `/` separators
   * (`../Structural/S-101.auxx`). Absent on the web and for a member without a file.
   */
  relativePath?: string
  /** The folder of `folders` the member is listed in; absent: at the top of the set. */
  folderId?: string
  /**
   * `reference` (project schema 9, P1): the document's home is another project; this one only
   * reads and links to it. `source` (project schema 19, VS6): a volume split into the members
   * naming it in `splitFrom`, kept hidden as their source. `issue` (project schema 19, VS16): an
   * issue PDF (a bulletin, ASI, addendum) whose pages were slipped into the drawings, kept hidden
   * as the issue. Absent: this project is the document's home (a document has one) and it is listed.
   */
  role?: ProjectMemberRole
  /**
   * Every discipline of a mixed PDF (project schema 19), the most frequent first
   * (`memberDisciplinesOf`), so filters and agents asking for "the structural sheets" find the
   * structural pages of a volume; present only with two or more, beside `discipline`.
   */
  disciplines?: SetDiscipline[]
  /**
   * Where a split file came from (project schema 19): the volume's document (a `source` member of
   * the same project) and the indexes of its pages this file holds, in order.
   */
  splitFrom?: ProjectMemberSplitFrom
  /**
   * On a split source a full re-issue replaced (project schema 19): the re-issue's document (the
   * family's newer source), so a re-issue under an unrelated name joins the family.
   */
  supersededBy?: string
}
/**
 * A member's role: `reference` (project schema 9, P1): homed in another project; `source` (project
 * schema 18, VS6): a volume split into files, kept hidden in this project (its home) as their source
 * (`isSourceMember`), left out of every visible list (`visibleMembers`); `issue` (project schema 19,
 * VS16): an issue PDF slipped into the drawings, hidden the same way (`isHiddenMember`).
 */
export type ProjectMemberRole = 'reference' | 'source' | 'issue'
/** `ProjectMember.splitFrom`: the source volume and its page indexes (0-based) in this file. */
interface ProjectMemberSplitFrom {
  documentId: string
  sourceIndexes: number[]
}
/** Project info (P5, project schema 9); every field present only when not blank. */
export interface ProjectInfo {
  client?: string
  address?: string
  /** ISO 8601 date (`2026-11-04`). */
  bidDate?: string
  /** The project's number. */
  number?: string
  /** Where the job is (project schema 13, R10): the tag rate tables and history are read by. */
  location?: string
  /** The kind of job (project schema 13, R10): the tag rate tables are suggested by (ED4). */
  projectType?: string
  /**
   * The job's typed measures (project schema 13, R11): gross SF, SFED, SF of SOG and mat, CY…, the
   * shape of an estimate's `info.measures`; each name once (case-insensitive), at least one, absent
   * when none.
   */
  measures?: ProjectMeasure[]
}
/** One typed measure of the job (project schema 13): a name, a finite value and a unit. */
export interface ProjectMeasure {
  name: string
  value: number
  unit: string
}
/** The markup template a project names (project schema 10): a template of one of its books. */
export interface ProjectMarkupTemplate {
  bookId: string
  templateId: string
}
/** A workbook template a project picked (project schema 34, WB25, WB36), one per trade. */
export interface ProjectTakeoffTemplate {
  /** The cost book that holds it. */
  bookId: string
  /** The book's `revisionId` last accepted: what `WB-T6` lists a family's changes against. */
  revision: string
}
/**
 * The takeoff sections a project holds (project schema 10): the shapes of a PDF template's
 * `conditions` and `zoneSets` sections (validated by the PDF app), and the style overrides. Since
 * project schema 43 `fields`, the project's fields (`records.fields`' shape), in place of
 * `zoneSets`, which only an older project read before its upgrade holds.
 */
export const PROJECT_TAKEOFF_SECTIONS = [
  'conditions',
  'zoneSets',
  'fields',
  // Project schema 49: the project's totals, no field (`takeoff-totals.ts`).
  'totals',
  'takeoffSummary',
  'markupsList',
  'statuses',
  'styleOverrides',
] as const
export type ProjectTakeoffSectionName = (typeof PROJECT_TAKEOFF_SECTIONS)[number]
/**
 * A project's takeoff setup as the library sees it: the sections unread (`unknown`), as a stored
 * template's. `styleOverrides` is `{ [pdfDocumentId]: { [conditionId]: style } }`. At least one
 * section; absent when the project has no setup.
 */
export type StoredProjectTakeoff = Partial<Record<ProjectTakeoffSectionName, unknown>>
/**
 * The parts of a project's sheet setup (project schema 23): the rest of a PDF document's setup
 * project sheets share, each a list in a PDF document's shape (validated by the PDF app).
 */
export const PROJECT_SHEET_SETUP_PARTS = [
  'layers',
  'savedScales',
  'colorPalettes',
  'visualSearches',
  'measurementTypes',
  // Project schema 30: the plain markups' types, at least one.
  'markupTypes',
] as const
export type ProjectSheetSetupPartName = (typeof PROJECT_SHEET_SETUP_PARTS)[number]
/**
 * A project's sheet setup as the library sees it: lists unread (`unknown`). Each part present only
 * when it differs from a new PDF document's; at least one; absent when none.
 */
export type StoredProjectSheetSetup = Partial<Record<ProjectSheetSetupPartName, unknown[]>>
export interface ProjectFolder {
  id: string
  name: string
}
export interface ProjectDocument {
  documentId: string
  name: string
  kind: 'project'
  projectSchemaVersion: typeof PROJECT_SCHEMA_VERSION
  revisionId: string
  /** ISO 8601; the library lists it. */
  modifiedAt?: string
  /** Client, address, bid date, number, location, project type and measures (P5); present only when not empty. */
  info?: ProjectInfo
  /**
   * The people on the job (project schema 29, PA1, PA2; `src/project-records/team.ts`): rows with
   * an id, a name and optionally an email, an organization account and a job role; present only
   * with at least one. Before schema 29 `info.team`, names. In the cloud a copy for offline reading
   * and for the estimate's picks; the server's project members decide access.
   */
  team?: ProjectTeamMember[]
  /** The project's cost books by library id (project schema 10), in order; absent when none. */
  costBookIds?: string[]
  /** The project's markup template (project schema 10); absent: none. */
  markupTemplate?: ProjectMarkupTemplate
  /** The project's takeoff setup (project schema 10); absent: none. */
  takeoff?: StoredProjectTakeoff
  /**
   * The rest of the setup project sheets share (project schema 23): layers, saved scales, color
   * palettes, Visual Searches and the non-condition measurement types; absent: a new PDF
   * document's.
   */
  sheetSetup?: StoredProjectSheetSetup
  /** The drawing phase of the set's documents (set schema 7, TG3); absent: unset. */
  phase?: DrawingPhase
  members: ProjectMember[]
  folders?: ProjectFolder[]
  /** The confirmed facts (`set-findings.ts`); present only with at least one. */
  findings?: SetFinding[]
  /**
   * Views on member PDFs tied to design levels or to other sheets (set schema 6); present only with
   * at least one.
   */
  sheetLinks?: SetSheetLink[]
  /** Set-wide form values by field name (FA36, set schema 4); present only with at least one. */
  formValues?: SetFormValues
  /**
   * The takeoff's guide state (set schema 7, TG5): project layers and the checklist, one per
   * project; present only when not empty (`compactTakeoffGuideState`).
   */
  guides?: TakeoffGuideState
  /**
   * The drawing register (project schema 11, P4; `project-register.ts`): sheets and their
   * revisions across files; present only with at least one.
   */
  sheets?: ProjectSheet[]
  /** The project's issues (project schema 11, P3, P9); present only with at least one. */
  issues?: ProjectIssue[]
  /**
   * The edge rules of slab region detection and Fill area (project schema 12, S8 and S9): ignored
   * lines and annotation layer names; present only when not empty (`compactRegionEdges`).
   */
  regionEdges?: SetRegionEdges
  /** The status set by hand (project schema 14, H8); absent: derived (`deriveStatus`). */
  status?: ProjectStatus
  /** The scope items every bid shows (project schema 14, H15); present only with at least one. */
  scope?: ProjectScopeItem[]
  /** Notes about the job (project schema 14, H7); present only with at least one. */
  notes?: ProjectNote[]
  /**
   * The companies of the Company directory picked for the project, each with its role (project
   * schema 15, H25; schema 14's own contacts before it); present only with at least one.
   */
  contacts?: ProjectContactPick[]
  /**
   * Schema 14's contacts not yet moved into the directory (project schema 15):
   * `migrateProjectContacts` empties it; present only with at least one.
   */
  legacyContacts?: LegacyProjectContact[]
  /** The project's files (project schema 14, H20); present only with at least one. */
  files?: ProjectFile[]
  /** The job a won bid became (project schema 14, H8, H18); absent: none. */
  job?: JobRecord
  /**
   * The level list (project schema 15, LG3; `project-levels.ts`): the levels confirmed (or edited)
   * from the drawings' proposals; present only with at least one.
   */
  levels?: ProjectLevel[]
  /** The project grid (project schema 15; `LG-3` fills it); absent: none yet. */
  grid?: ProjectGrid
  /** Areas in project grid space (project schema 15, LG14); present only with at least one. */
  areas?: ProjectArea[]
  /**
   * The project's display units (project schema 17, BA11): lengths its boards show and the PDF
   * app's units inside the project. Absent: inches (`projectUnits`).
   */
  units?: ProjectUnits
  /**
   * The settings a new board of the project starts with (project schema 17, BA11, Q4): copied into
   * the board when it is made, never followed after. Absent: the boards' own defaults.
   */
  boardDefaults?: ProjectBoardDefaults
  /**
   * The levels rejected from the drawings' proposals (project schema 18; `project-levels.ts`):
   * their names are not proposed again; present only with at least one.
   */
  rejectedLevels?: RejectedLevel[]
  /**
   * The pairs of levels whose suggestion to merge was dismissed (project schema 20, LM3): two
   * level ids each, sorted, each pair once; present only with at least one.
   */
  dismissedLevelMerges?: [string, string][]
  /**
   * The project's setup revision (project schema 21): raised by a setup change whose cascade must
   * reach every sheet, so a sheet whose records applied an older one (`SheetRecords.setupRevision`)
   * knows it is behind. Absent: 0.
   */
  setupRevision?: number
  /**
   * `false` (project schema 26): callouts read at intake and after a bulletin are not linked by
   * themselves (Batch Link and Auto-setup still link them on demand). Absent: they are.
   */
  autoLinks?: false
  /**
   * `false` (step `project-auto-ocr`): scans and SHX drawings are not automatically OCR'd on
   * intake (manual OCR on demand still works). Absent: they are.
   */
  autoOcr?: false
  /**
   * The source records (project schema 32, PF7; `project-sources.ts`): each PDF taken in from a
   * bound folder, so every computer recognizes it by path, size and time; present only with at
   * least one.
   */
  sourceFiles?: ProjectSourceFile[]
  /**
   * The folder hints (project schema 32; written by `PF-5`): folders a teammate's computer can bind
   * too; present only with at least one.
   */
  folderHints?: ProjectFolderHint[]
  /**
   * The takeoff's own rows (project schema 33, WB1, WB5; `src/project-records/takeoff-rows.ts`):
   * hand rows and corrected values, the same for every bid. Absent: none yet. Not `takeoff`, which
   * is the takeoff's setup.
   */
  takeoffRows?: ProjectTakeoffRows
  /**
   * The workbook templates picked (project schema 34), one per trade. Tabs and columns read the
   * book live (WB24); what was applied lands in `takeoff`. Present only with at least one; absent:
   * a template-free project (WB39).
   */
  takeoffTemplates?: ProjectTakeoffTemplate[]
  /**
   * The takeoff's sign-off (project schema 38, WB11; `src/project-records/takeoff-sign-off.ts`): who
   * took off and reviewed each sheet, its plans' date, and the issues made. Nothing reads it to
   * price. Absent: none yet.
   */
  takeoffSignOff?: ProjectTakeoffSignOff
  /**
   * Levels renumbered between issues (project schema 42, RL12; `level-shifts.ts`): rules scoped to
   * one issue mapping the level names its drawings read onto the project's levels; present only
   * with at least one.
   */
  levelShifts?: LevelShift[]
  /** Names of two issues the person said are not one level (RL13); present only with at least one. */
  levelsNotSame?: LevelsNotSame[]
  /**
   * takeoff-fields.md M1 (project schema 43): the "What changed on upgrade" note of the project's
   * takeoff setup, one line each for what the fields upgrade dropped or merged, shown once when the
   * project opens and then removed. Absent: nothing to say; never empty.
   */
  fieldsUpgradeNote?: string[]
  /**
   * Named lists of whole sheets, shared by everyone on the project (project schema 50, SC1 to SC4;
   * `src/pdf/project/sheet-collections.ts`); present only with at least one. Part of the project
   * store's register (`ProjectRegisterState`), so each edit is one undo step.
   */
  sheetCollections?: ProjectSheetCollection[]
}

export type { ProjectSheetCollection }

/** A project's display units (project schema 17): millimetres or inches. */
export type ProjectUnits = 'mm' | 'in'

/** What a new board of the project starts with (project schema 17, BA11). */
export interface ProjectBoardDefaults {
  /** Whether a new board's clips follow newer page versions (`BoardSettings.revisions`). */
  revisions: 'ask' | 'follow'
  /** A new board's connector style (`BoardSettings.connectorStyle`). */
  connectorStyle: BoardLineStyle
}

/** The project's display units: its `units`, inches when absent. */
export const projectUnits = (project: Pick<ProjectDocument, 'units'>): ProjectUnits =>
  project.units ?? 'in'

/** A member's kind: `pdf` when absent. */
export const projectMemberKind = (member: ProjectMember): ProjectMemberKind => member.kind ?? 'pdf'
/** Whether `member` is a split volume kept hidden as its files' source (VS6, project schema 19). */
export const isSourceMember = (member: Pick<ProjectMember, 'role'>): boolean =>
  member.role === 'source'
/** Whether `member` is an issue PDF kept as the issue its pages came with (VS16, schema 19). */
export const isIssueMember = (member: Pick<ProjectMember, 'role'>): boolean =>
  member.role === 'issue'
/** Whether `member` is kept hidden: a split source (VS6) or an issue PDF (VS16). */
export const isHiddenMember = (member: Pick<ProjectMember, 'role'>): boolean =>
  isSourceMember(member) || isIssueMember(member)
/**
 * The members the project shows and reads across (VS6, VS16): all but split sources and issues. The Set panel and
 * Project Home, the set order (`setMemberGroups`) and with it Next sheet, the set-wide search, the
 * Markups List across a set and Export set, the drawing index's set-wide reads and agents' member
 * listings read these; a reference is visible.
 */
export const visibleMembers = <Member extends Pick<ProjectMember, 'role'>>(set: {
  members: readonly Member[]
}): Member[] => set.members.filter((member) => !isHiddenMember(member))
/** The visible members that are PDF documents (split sources left out, VS6). */
export const pdfMembers = (set: ProjectDocument): ProjectMember[] =>
  visibleMembers(set).filter((member) => projectMemberKind(member) === 'pdf')
/** The source volumes of the project's split files (VS6). */
export const sourceMembers = (set: ProjectDocument): ProjectMember[] =>
  set.members.filter(isSourceMember)
/** The members that are designs. */
export const designMembers = (set: ProjectDocument): ProjectMember[] =>
  set.members.filter((member) => projectMemberKind(member) === 'design')
/**
 * The visible members of `discipline`: their own, or one of a mixed PDF's `disciplines` (VS11).
 */
export const membersOfDiscipline = (
  set: ProjectDocument,
  discipline: SetDiscipline,
): ProjectMember[] =>
  visibleMembers(set).filter(
    (member) => member.discipline === discipline || !!member.disciplines?.includes(discipline),
  )
/** A member's drawing phase: its own, else the set's; undefined when neither is set (TG3). */
export const memberPhase = (
  set: ProjectDocument,
  member: ProjectMember,
): DrawingPhase | undefined => member.phase ?? set.phase
/** The members that are estimates. */
export const estimateMembers = (set: ProjectDocument): ProjectMember[] =>
  set.members.filter((member) => projectMemberKind(member) === 'estimate')
/** The members that are detail boards (set schema 8). */
export const boardMembers = (set: ProjectDocument): ProjectMember[] =>
  set.members.filter((member) => projectMemberKind(member) === 'board')

export const PROJECT_DOCUMENT_KEYS = keysOf<ProjectDocument>()([
  'documentId',
  'name',
  'kind',
  'projectSchemaVersion',
  'revisionId',
  'modifiedAt',
  'info',
  'team',
  'costBookIds',
  'markupTemplate',
  'takeoff',
  'sheetSetup',
  'phase',
  'members',
  'folders',
  'findings',
  'sheetLinks',
  'formValues',
  'guides',
  'sheets',
  'issues',
  'regionEdges',
  'status',
  'scope',
  'notes',
  'contacts',
  'legacyContacts',
  'files',
  'job',
  'levels',
  'grid',
  'areas',
  'units',
  'boardDefaults',
  'rejectedLevels',
  'dismissedLevelMerges',
  'setupRevision',
  'autoLinks',
  'autoOcr',
  'sourceFiles',
  'folderHints',
  'takeoffRows',
  'takeoffTemplates',
  'takeoffSignOff',
  'levelShifts',
  'levelsNotSame',
  'fieldsUpgradeNote',
  'sheetCollections',
])
const BOARD_DEFAULTS_KEYS = keysOf<ProjectBoardDefaults>()(['revisions', 'connectorStyle'])
const MEMBER_KEYS = keysOf<ProjectMember>()([
  'documentId',
  'fileName',
  'kind',
  'discipline',
  'phase',
  'relativePath',
  'folderId',
  'role',
  'disciplines',
  'splitFrom',
  'supersededBy',
])
const INFO_TEXT_KEYS = [
  'client',
  'address',
  'bidDate',
  'number',
  'location',
  'projectType',
] as const
const INFO_KEYS = keysOf<ProjectInfo>()([...INFO_TEXT_KEYS, 'measures'])
const FOLDER_KEYS = keysOf<ProjectFolder>()(['id', 'name'])

const SPLIT_FROM_KEYS = keysOf<ProjectMemberSplitFrom>()(['documentId', 'sourceIndexes'])

/**
 * The errors of a member's `splitFrom` (VS6): a source document other than the member, and its
 * page indexes, at least one, whole, not negative and each once. The source member itself may be
 * gone (removed from the project later): the split file keeps where it came from.
 */
function splitFromErrors(value: unknown, where: string): string[] {
  if (!isPlainObject(value)) return [`${where} needs its split source as an object.`]
  const errors: string[] = []
  if (unsupportedKeys(value, SPLIT_FROM_KEYS).length)
    errors.push(`${where} has unsupported fields in its split source.`)
  if (!isSafeId(value.documentId)) errors.push(`${where} needs a valid split source document id.`)
  const indexes = value.sourceIndexes
  if (
    !Array.isArray(indexes) ||
    !indexes.length ||
    !indexes.every((index) => Number.isInteger(index) && index >= 0) ||
    new Set(indexes).size !== indexes.length
  )
    errors.push(`${where} needs the source’s page indexes, each once.`)
  return errors
}

/**
 * The errors of a set document at the current `setSchemaVersion`; empty when it is valid. Exact
 * keys everywhere; member ids and folder ids unique; a member's folder must exist.
 */
export function projectDocumentErrors(value: unknown): string[] {
  if (!isPlainObject(value)) return ['A project must be an object.']
  const errors: string[] = []
  const extra = unsupportedKeys(value, PROJECT_DOCUMENT_KEYS)
  if (extra.length) errors.push(`A project has unsupported fields: ${extra.join(', ')}.`)
  if (value.kind !== 'project') errors.push('A project must have kind "project".')
  if (!isSafeId(value.documentId)) errors.push('A project needs a valid document id.')
  if (typeof value.name !== 'string') errors.push('A project needs a name.')
  if (value.projectSchemaVersion !== PROJECT_SCHEMA_VERSION)
    errors.push(`A project needs project schema version ${PROJECT_SCHEMA_VERSION}.`)
  if (!isSafeId(value.revisionId)) errors.push('A project needs a revision id.')
  if (value.modifiedAt !== undefined && typeof value.modifiedAt !== 'string')
    errors.push('A project’s modified time must be text.')
  if (value.phase !== undefined && !isDrawingPhase(value.phase))
    errors.push('A project names a drawing phase the app does not know.')
  if (value.info !== undefined) {
    const info = value.info
    if (
      !isPlainObject(info) ||
      !Object.keys(info).length ||
      unsupportedKeys(info, INFO_KEYS).length ||
      INFO_TEXT_KEYS.some((key) => info[key] !== undefined && !isNonBlankText(info[key]))
    )
      errors.push(
        'A project’s info must hold only filled-in client, address, bid date, number, location, project type and measures.',
      )
    else {
      if (info.measures !== undefined && !isMeasureList(info.measures))
        errors.push(
          'A project’s measures must be a list of a name, a value and a unit each, every name once, or absent.',
        )
    }
  }
  if (value.costBookIds !== undefined) {
    const ids = value.costBookIds
    if (
      !Array.isArray(ids) ||
      !ids.length ||
      !ids.every((id) => isSafeId(id)) ||
      new Set(ids).size !== ids.length
    )
      errors.push('A project’s cost books must be a list of document ids, each once, or absent.')
  }
  if (value.markupTemplate !== undefined) {
    const template = value.markupTemplate
    if (
      !isPlainObject(template) ||
      unsupportedKeys(template, ['bookId', 'templateId']).length ||
      !isSafeId(template.bookId) ||
      !isNonBlankText(template.templateId)
    )
      errors.push('A project’s markup template needs a book id and a template id.')
  }
  errors.push(...projectTakeoffEnvelopeErrors(value.takeoff))
  errors.push(...projectSheetSetupEnvelopeErrors(value.sheetSetup))
  const note = value.fieldsUpgradeNote
  if (
    note !== undefined &&
    (!Array.isArray(note) || !note.length || !note.every((line) => isNonBlankText(line)))
  )
    errors.push('A project’s fields upgrade note needs at least one line, or none.')

  const folderIds = new Set<string>()
  if (value.folders !== undefined) {
    if (!Array.isArray(value.folders) || value.folders.length === 0)
      errors.push('A project’s folders must be a list of at least one folder, or absent.')
    else
      for (const [index, folder] of value.folders.entries()) {
        const where = `Project folder ${index + 1}`
        if (!isPlainObject(folder)) {
          errors.push(`${where} must be an object.`)
          continue
        }
        if (unsupportedKeys(folder, FOLDER_KEYS).length)
          errors.push(`${where} has unsupported fields.`)
        if (!isSafeId(folder.id)) errors.push(`${where} needs a valid id.`)
        else if (folderIds.has(folder.id)) errors.push(`${where} repeats the id “${folder.id}”.`)
        else folderIds.add(folder.id)
        if (!isNonBlankText(folder.name)) errors.push(`${where} needs a name.`)
      }
  }

  if (!Array.isArray(value.members)) errors.push('A project needs a list of members.')
  else {
    const memberIds = new Set<string>()
    for (const [index, member] of value.members.entries()) {
      const where = `Project member ${index + 1}`
      if (!isPlainObject(member)) {
        errors.push(`${where} must be an object.`)
        continue
      }
      if (unsupportedKeys(member, MEMBER_KEYS).length)
        errors.push(`${where} has unsupported fields.`)
      if (!isSafeId(member.documentId)) errors.push(`${where} needs a valid document id.`)
      else if (member.documentId === value.documentId)
        errors.push(`${where} cannot be the project itself.`)
      else if (memberIds.has(member.documentId))
        errors.push(`${where} repeats the document “${member.documentId}”.`)
      else memberIds.add(member.documentId)
      if (typeof member.fileName !== 'string') errors.push(`${where} needs a file name.`)
      if (
        member.kind !== undefined &&
        member.kind !== 'pdf' &&
        member.kind !== 'design' &&
        member.kind !== 'estimate' &&
        member.kind !== 'board'
      )
        errors.push(`${where} must be a PDF, a design, an estimate or a board.`)
      if (member.discipline !== undefined && !isSetDiscipline(member.discipline))
        errors.push(`${where} names a discipline the app does not know.`)
      if (member.phase !== undefined && !isDrawingPhase(member.phase))
        errors.push(`${where} names a drawing phase the app does not know.`)
      if (member.relativePath !== undefined && !isNonBlankText(member.relativePath))
        errors.push(`${where} needs a relative path or none.`)
      if (
        member.role !== undefined &&
        member.role !== 'reference' &&
        member.role !== 'source' &&
        member.role !== 'issue'
      )
        errors.push(`${where} must be a reference, a source, an issue or have no role.`)
      if (
        (member.role === 'source' || member.role === 'issue') &&
        member.kind !== undefined &&
        member.kind !== 'pdf'
      )
        errors.push(`${where} can be a source or an issue only as a PDF.`)
      if (member.supersededBy !== undefined) {
        if (member.role !== 'source') errors.push(`${where} can be superseded only as a source.`)
        if (!isSafeId(member.supersededBy))
          errors.push(`${where} needs a valid document id for what superseded it.`)
        else if (member.supersededBy === member.documentId)
          errors.push(`${where} cannot be superseded by itself.`)
      }
      if (member.disciplines !== undefined) {
        const list = member.disciplines
        if (
          !Array.isArray(list) ||
          list.length < 2 ||
          !list.every(isSetDiscipline) ||
          new Set(list).size !== list.length
        )
          errors.push(`${where} needs two or more different disciplines the app knows, or none.`)
      }
      if (member.splitFrom !== undefined) errors.push(...splitFromErrors(member.splitFrom, where))
      if (isPlainObject(member.splitFrom) && member.splitFrom.documentId === member.documentId)
        errors.push(`${where} cannot be split from itself.`)
      if (member.folderId !== undefined && !folderIds.has(member.folderId as string))
        errors.push(`${where} names a folder the project does not have.`)
    }
  }
  errors.push(
    ...findingsErrors(value.findings),
    ...sheetLinksErrors(value.sheetLinks),
    ...setFormValuesErrors(value.formValues),
    ...takeoffGuideStateErrors(value.guides, 'The project’s guide state', { project: true }),
    ...projectRegisterErrors(value.sheets, value.issues),
    ...projectSheetCollectionsErrors(value.sheetCollections),
    ...levelShiftsErrors(value.levelShifts),
    ...levelsNotSameErrors(value.levelsNotSame),
    ...regionEdgesErrors(value.regionEdges),
    ...projectStatusErrors(value.status),
    ...projectTeamErrors(value.team),
    ...projectScopeErrors(value.scope),
    ...projectNotesErrors(value.notes),
    ...projectContactsErrors(value.contacts),
    ...legacyProjectContactsErrors(value.legacyContacts),
    ...contactIdErrors(value.contacts, value.legacyContacts),
    ...projectFilesErrors(value.files),
    ...jobRecordErrors(value.job),
    ...projectLevelsErrors(value.levels),
    ...projectRejectedLevelsErrors(
      value.rejectedLevels,
      Array.isArray(value.levels) ? (value.levels as ProjectLevel[]) : [],
    ),
    ...projectGridErrors(value.grid),
    ...projectAreasErrors(value.areas),
    ...dismissedLevelMergesErrors(value.dismissedLevelMerges),
    ...projectUnitsErrors(value.units, value.boardDefaults),
    ...(value.setupRevision === undefined ||
    (typeof value.setupRevision === 'number' &&
      Number.isSafeInteger(value.setupRevision) &&
      value.setupRevision > 0)
      ? []
      : ['A project’s setup revision must be a whole number above 0, or absent.']),
    ...(value.autoLinks === undefined || value.autoLinks === false
      ? []
      : ['A project’s automatic links setting must be false, or absent.']),
    ...(value.autoOcr === undefined || value.autoOcr === false
      ? []
      : ['A project’s automatic OCR setting must be false, or absent.']),
    ...projectSourceFilesErrors(value.sourceFiles),
    ...projectFolderHintsErrors(value.folderHints),
    ...projectTakeoffRowsErrors(value.takeoffRows),
    ...projectTakeoffTemplatesErrors(value.takeoffTemplates),
    ...projectTakeoffSignOffErrors(value.takeoffSignOff),
  )
  return errors
}

/** The templates picked (project schema 34): a book id and a revision each, every book once. */
function projectTakeoffTemplatesErrors(value: unknown): string[] {
  if (value === undefined) return []
  const where = 'A project’s takeoff templates'
  if (!Array.isArray(value) || !value.length) return [`${where} must be a list, or absent.`]
  const ok = value.every(
    (pick) =>
      isPlainObject(pick) &&
      !unsupportedKeys(pick, ['bookId', 'revision']).length &&
      isSafeId(pick.bookId) &&
      isSafeId(pick.revision),
  )
  if (!ok) return [`${where} each need a book id and a revision.`]
  return new Set(value.map((pick: ProjectTakeoffTemplate) => pick.bookId)).size === value.length
    ? []
    : [`${where} name a book twice.`]
}

/** The dismissed merge suggestions (project schema 20): pairs of two level ids, sorted, once each. */
function dismissedLevelMergesErrors(value: unknown): string[] {
  if (value === undefined) return []
  const where = 'A project’s dismissed level merges'
  if (!Array.isArray(value) || !value.length || value.length > 2_000)
    return [`${where} must be a list of 1 to 2000 pairs, or absent.`]
  const seen = new Set<string>()
  for (const pair of value) {
    if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(isSafeId) || !(pair[0] < pair[1]))
      return [`${where} must be pairs of two different level ids, sorted.`]
    const key = pair.join('\n')
    if (seen.has(key)) return [`${where} name a pair twice.`]
    seen.add(key)
  }
  return []
}

/** The project's units and board defaults (project schema 17), each absent or valid. */
function projectUnitsErrors(units: unknown, defaults: unknown): string[] {
  const errors: string[] = []
  if (units !== undefined && units !== 'mm' && units !== 'in')
    errors.push('A project’s units must be mm or in, or absent.')
  if (defaults === undefined) return errors
  if (!isPlainObject(defaults)) return [...errors, 'A project’s board defaults must be an object.']
  if (unsupportedKeys(defaults, BOARD_DEFAULTS_KEYS).length)
    errors.push('A project’s board defaults have unsupported fields.')
  if (defaults.revisions !== 'ask' && defaults.revisions !== 'follow')
    errors.push('A project’s board defaults need revisions ask or follow.')
  if (!boardLineStyleSchema.safeParse(defaults.connectorStyle).success)
    errors.push('A project’s board defaults need a valid connector style.')
  return errors
}

/** An id once across a project's picks and its legacy contacts (schema 15). */
function contactIdErrors(picks: unknown, legacy: unknown): string[] {
  if (!Array.isArray(picks) || !Array.isArray(legacy)) return []
  const ids = new Set(picks.map((pick) => (isPlainObject(pick) ? pick.id : undefined)))
  return legacy.some((contact) => isPlainObject(contact) && ids.has(contact.id))
    ? ['A project’s legacy contacts and contacts must not share an id.']
    : []
}

/** A list of measures (project schema 13), at least one, names not blank and once. */
function isMeasureList(value: unknown): boolean {
  if (!Array.isArray(value) || !value.length) return false
  const ok = value.every(
    (measure) =>
      isPlainObject(measure) &&
      !unsupportedKeys(measure, ['name', 'value', 'unit']).length &&
      isNonBlankText(measure.name) &&
      isNonBlankText(measure.unit) &&
      typeof measure.value === 'number' &&
      Number.isFinite(measure.value),
  )
  return (
    ok &&
    new Set(value.map((measure: ProjectMeasure) => measure.name.trim().toLowerCase())).size ===
      value.length
  )
}

/**
 * The envelope errors of a project's `takeoff` (absent is valid): an object of the known sections,
 * at least one; `conditions` an object with `folders` and `conditions` lists, `zoneSets` a list,
 * `styleOverrides` an object of objects by PDF id. The sections' content is the PDF app's to check.
 */
export function projectTakeoffEnvelopeErrors(value: unknown): string[] {
  if (value === undefined) return []
  const where = 'A project’s takeoff setup'
  if (!isPlainObject(value)) return [`${where} must be an object.`]
  const unknown = unsupportedKeys(value, PROJECT_TAKEOFF_SECTIONS)
  if (unknown.length) return [`${where} has unknown sections: ${unknown.join(', ')}.`]
  if (!PROJECT_TAKEOFF_SECTIONS.some((name) => value[name] !== undefined))
    return [`${where} is absent when it holds nothing, never empty.`]
  const errors: string[] = []
  const conditions = value.conditions
  if (
    conditions !== undefined &&
    (!isPlainObject(conditions) ||
      !Array.isArray(conditions.folders) ||
      !Array.isArray(conditions.conditions))
  )
    errors.push(`${where} needs folders and conditions in its conditions.`)
  if (value.zoneSets !== undefined && !Array.isArray(value.zoneSets))
    errors.push(`${where}’s zone sets must be a list.`)
  if (value.fields !== undefined && !Array.isArray(value.fields))
    errors.push(`${where}’s fields must be a list.`)
  errors.push(...takeoffTotalsErrors(value.totals))
  const summary = value.takeoffSummary
  if (
    summary !== undefined &&
    (!isPlainObject(summary) || !isPlainObject(summary.setup) || !Array.isArray(summary.views))
  )
    errors.push(`${where} needs a setup and views in its Takeoff Summary.`)
  if (value.markupsList !== undefined && !isPlainObject(value.markupsList))
    errors.push(`${where}’s Markups List must be an object.`)
  if (value.statuses !== undefined && !Array.isArray(value.statuses))
    errors.push(`${where}’s statuses must be a list.`)
  const overrides = value.styleOverrides
  if (overrides !== undefined) {
    if (
      !isPlainObject(overrides) ||
      !Object.keys(overrides).length ||
      Object.entries(overrides).some(
        ([pdfId, byCondition]) =>
          !isSafeId(pdfId) ||
          !isPlainObject(byCondition) ||
          !Object.keys(byCondition).length ||
          Object.entries(byCondition).some(([id, style]) => !isSafeId(id) || !isPlainObject(style)),
      )
    )
      errors.push(`${where}’s style overrides must be styles by PDF and condition, never empty.`)
  }
  return errors
}

/**
 * The envelope errors of a project's `sheetSetup` (project schema 23; absent is valid): an object
 * of the known parts, at least one, each a list (`layers` and `measurementTypes` not empty, as a
 * PDF document's). The parts' content is the PDF app's to check.
 */
export function projectSheetSetupEnvelopeErrors(value: unknown): string[] {
  if (value === undefined) return []
  const where = 'A project’s sheet setup'
  if (!isPlainObject(value)) return [`${where} must be an object.`]
  const unknown = unsupportedKeys(value, PROJECT_SHEET_SETUP_PARTS)
  if (unknown.length) return [`${where} has unknown parts: ${unknown.join(', ')}.`]
  if (!PROJECT_SHEET_SETUP_PARTS.some((name) => value[name] !== undefined))
    return [`${where} is absent when it holds nothing, never empty.`]
  const errors: string[] = []
  for (const name of PROJECT_SHEET_SETUP_PARTS) {
    const part = value[name]
    if (part === undefined) continue
    if (!Array.isArray(part)) errors.push(`${where}’s ${name} must be a list.`)
    else if (
      (name === 'layers' || name === 'measurementTypes' || name === 'markupTypes') &&
      !part.length
    )
      errors.push(`${where}’s ${name} must not be empty.`)
  }
  return errors
}

/** Whether `value` is a form value's shape (as `isPdfFormValue`). */
export function isSetFormValue(value: unknown): value is SetFormValue {
  if (typeof value === 'string' || typeof value === 'boolean') return true
  if (Array.isArray(value)) return value.every((item) => typeof item === 'string')
  return isPlainObject(value) && typeof value.radio === 'string' && Object.keys(value).length === 1
}

/** The errors of a set's `formValues` (absent is valid; never empty; names not blank). */
export function setFormValuesErrors(value: unknown): string[] {
  if (value === undefined) return []
  if (!isPlainObject(value)) return ['A project’s form values must be an object.']
  const names = Object.keys(value)
  if (!names.length) return ['A project’s form values are absent when there is none, never empty.']
  const errors: string[] = []
  for (const name of names) {
    if (!name.trim() || name === '__proto__')
      errors.push(`A project’s form value has a field name that cannot be saved (“${name}”).`)
    else if (!isSetFormValue(value[name]))
      errors.push(
        `The project’s form value of “${name}” must be text, true or false, a list of texts, or a radio choice.`,
      )
  }
  return errors
}

export const isProjectDocument = (value: unknown): value is ProjectDocument =>
  projectDocumentErrors(value).length === 0

/** What `readProjectDocument` gives: the set at the current version, or why it is refused. */
export type ProjectDocumentRead =
  | { status: 'read'; document: ProjectDocument }
  | { status: 'refused'; code: 'invalid' | 'unsupported'; errors: string[] }

/**
 * A stored or imported project, upgraded to `PROJECT_SCHEMA_VERSION` through `PROJECT_CHAIN` and
 * validated as a whole. A project of a newer version, one older than `PROJECT_BASELINE_SCHEMA` and
 * a set saved before projects (kind `set`) are `unsupported`, anything invalid `invalid`. A new
 * object; the input is not changed.
 */
export function readProjectDocument(value: unknown): ProjectDocumentRead {
  if (!isPlainObject(value)) return refused('invalid', ['A project must be an object.'])
  if (value.kind === 'set') return refused('unsupported', [PROJECT_OLDER_MESSAGE])
  const version = value.projectSchemaVersion
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1)
    return refused('invalid', ['A project needs a project schema version.'])
  if (version > PROJECT_SCHEMA_VERSION)
    return refused('unsupported', [
      'This project was saved by a newer version. Update the app to open it.',
    ])
  let upgraded: unknown
  try {
    upgraded = PROJECT_CHAIN.upgrade(value)
  } catch (error) {
    if (error instanceof UpgradeRefusal) return refused('unsupported', [error.message])
    throw error
  }
  const document = upgraded === value ? structuredClone(value) : upgraded
  const errors = projectDocumentErrors(document)
  return errors.length
    ? refused('invalid', errors)
    : { status: 'read', document: document as ProjectDocument }
}

/** The ids of the documents `project` is the home of (members without a role). */
export const homeMemberIds = (project: ProjectDocument): string[] =>
  project.members.filter((member) => member.role !== 'reference').map((member) => member.documentId)

/** Whether `member` is a reference (P1): held by the project, homed in another. */
export const isReferenceMember = (member: ProjectMember): boolean => member.role === 'reference'

const refused = (code: 'invalid' | 'unsupported', errors: string[]): ProjectDocumentRead => ({
  status: 'refused',
  code,
  errors,
})

/** A new, empty project (or one of `members`), at a new id and revision. */
export function createProjectDocument(options: {
  name: string
  members?: readonly ProjectMember[]
  documentId?: string
  now?: Date
}): ProjectDocument {
  return {
    documentId: options.documentId ?? crypto.randomUUID(),
    name: options.name.trim(),
    kind: 'project',
    projectSchemaVersion: PROJECT_SCHEMA_VERSION,
    revisionId: crypto.randomUUID(),
    modifiedAt: (options.now ?? new Date()).toISOString(),
    members: structuredClone([...(options.members ?? [])]),
  }
}

/**
 * `document` after `change` as one new revision (a new `revisionId` and `modifiedAt`); `change`
 * edits a copy. Empty `folders`, `findings`, `sheetLinks`, `formValues`, `guides`, `info` fields
 * (an empty measures list too), `team` (rows trimmed, a row without a name dropped, blank
 * optional fields removed),
 * `costBookIds`, `takeoff`, `sheetSetup`, `regionEdges`, `scope`, `notes`, `contacts`, `files`, `levels`,
 * `rejectedLevels`, `dismissedLevelMerges` and `areas` are dropped; the levels are compacted (`compactProjectLevels`: trimmed, `order` from 0).
 * The result is not validated here: the library
 * refuses an invalid set when it saves it.
 */
export function reviseProjectDocument(
  document: ProjectDocument,
  change: (draft: ProjectDocument) => void,
  now = new Date(),
): ProjectDocument {
  const draft = structuredClone(document)
  change(draft)
  if (draft.folders?.length === 0) delete draft.folders
  if (draft.findings?.length === 0) delete draft.findings
  if (draft.sheetLinks?.length === 0) delete draft.sheetLinks
  if (draft.formValues && Object.keys(draft.formValues).length === 0) delete draft.formValues
  if (draft.sheets?.length === 0) delete draft.sheets
  if (draft.issues?.length === 0) delete draft.issues
  if (draft.scope?.length === 0) delete draft.scope
  if (draft.notes?.length === 0) delete draft.notes
  if (draft.contacts?.length === 0) delete draft.contacts
  if (draft.legacyContacts?.length === 0) delete draft.legacyContacts
  if (draft.contacts)
    for (const pick of draft.contacts) if (pick.personIds?.length === 0) delete pick.personIds
  if (draft.files?.length === 0) delete draft.files
  if (draft.sourceFiles?.length === 0) delete draft.sourceFiles
  if (draft.folderHints?.length === 0) delete draft.folderHints
  if (draft.issues)
    for (const issue of draft.issues) {
      if (issue.compare?.length === 0) delete issue.compare
      if (issue.resolutions?.length === 0) delete issue.resolutions
    }
  if (draft.info) {
    for (const key of INFO_TEXT_KEYS) if (!draft.info[key]?.trim()) delete draft.info[key]
    if (draft.info.measures) {
      // Names trimmed, the first of a name kept, none left: absent.
      const seen = new Set<string>()
      draft.info.measures = draft.info.measures
        .map((measure) => ({ ...measure, name: measure.name.trim(), unit: measure.unit.trim() }))
        .filter(
          (measure) =>
            measure.name &&
            !seen.has(measure.name.toLowerCase()) &&
            seen.add(measure.name.toLowerCase()),
        )
      if (!draft.info.measures.length) delete draft.info.measures
    }
    if (!Object.keys(draft.info).length) delete draft.info
  }
  if (draft.team) {
    // Names and optional fields trimmed, blanks removed, a row without a name dropped.
    draft.team = draft.team
      .map((member) => {
        const row: ProjectTeamMember = { id: member.id, name: member.name.trim() }
        for (const key of ['email', 'userId', 'jobRole'] as const) {
          const text = member[key]?.trim()
          if (text) row[key] = text
        }
        return row
      })
      .filter((member) => member.name)
    if (!draft.team.length) delete draft.team
  }
  if (draft.costBookIds) {
    draft.costBookIds = [...new Set(draft.costBookIds)]
    if (!draft.costBookIds.length) delete draft.costBookIds
  }
  if (draft.takeoff) {
    const takeoff = draft.takeoff as Record<string, unknown>
    for (const name of PROJECT_TAKEOFF_SECTIONS)
      if (takeoff[name] === undefined) delete takeoff[name]
    if (!Object.keys(takeoff).length) delete draft.takeoff
  }
  if (draft.sheetSetup) {
    const sheetSetup = draft.sheetSetup as Record<string, unknown>
    for (const name of PROJECT_SHEET_SETUP_PARTS)
      if (sheetSetup[name] === undefined) delete sheetSetup[name]
    if (!Object.keys(sheetSetup).length) delete draft.sheetSetup
  }
  const guides = compactTakeoffGuideState(draft.guides)
  if (guides) draft.guides = guides
  else delete draft.guides
  const regionEdges = compactRegionEdges(draft.regionEdges)
  if (regionEdges) draft.regionEdges = regionEdges
  else delete draft.regionEdges
  if (draft.levels?.length) draft.levels = compactProjectLevels(draft.levels)
  else delete draft.levels
  if (draft.rejectedLevels?.length === 0) delete draft.rejectedLevels
  if (draft.dismissedLevelMerges?.length === 0) delete draft.dismissedLevelMerges
  if (draft.levelShifts?.length === 0) delete draft.levelShifts
  if (draft.levelsNotSame?.length === 0) delete draft.levelsNotSame
  if (draft.sheetCollections?.length === 0) delete draft.sheetCollections
  if (draft.areas?.length === 0) delete draft.areas
  // PLV1, PLV18: the system Levels field follows the level list, in this same step.
  levelsFieldInStep(document, draft)
  draft.revisionId = crypto.randomUUID()
  draft.modifiedAt = now.toISOString()
  return draft
}

/**
 * `reviseProjectDocument` for changes of these fields alone, normalized the same way, sharing every
 * other field with `document` instead of cloning it: what the settings dialog's draft replays on a
 * project of thousands of sheets.
 */
export function patchProjectDocument(
  document: ProjectDocument,
  fields: Partial<
    Pick<
      ProjectDocument,
      'levels' | 'findings' | 'sheetLinks' | 'rejectedLevels' | 'dismissedLevelMerges' | 'grid'
    >
  >,
  now = new Date(),
): ProjectDocument {
  const next: ProjectDocument = { ...document, ...fields }
  for (const field of ['findings', 'sheetLinks', 'rejectedLevels', 'dismissedLevelMerges'] as const)
    if (next[field]?.length === 0 || (field in fields && fields[field] === undefined))
      delete next[field]
  if ('grid' in fields && fields.grid === undefined) delete next.grid
  if (next.levels?.length) {
    if (fields.levels) next.levels = compactProjectLevels(next.levels)
  } else delete next.levels
  // PLV1, PLV18: the system Levels field follows the level list, as in `reviseProjectDocument`.
  levelsFieldInStep(document, next)
  next.revisionId = crypto.randomUUID()
  next.modifiedAt = now.toISOString()
  return next
}

/** The JSON of a project as the library and `project.json` in an `.auxx` hold it. */
export function serializeProjectDocument(document: ProjectDocument): string {
  return JSON.stringify(document)
}

/**
 * The cost books a project's documents read (P5, project schema 10): the project's own
 * (`costBookIds`, in its order) when it names any that are found among `books`, else every book.
 * The PDF app's pricing (Cost tile, Pricing, Suggest pricing, families from a book) reads them.
 */
export function projectCostBooks<T extends { documentId: string }>(
  books: readonly T[],
  project: Pick<ProjectDocument, 'costBookIds'> | null | undefined,
): T[] {
  const ids = project?.costBookIds ?? []
  const own = ids.flatMap((id) => books.filter((book) => book.documentId === id))
  return own.length ? own : [...books]
}

/**
 * The books an estimate prices from (P5): its own when it names any, else its home project's
 * (`costBookIds`), else none.
 */
export function estimateBookIds(
  estimate: { books: readonly { bookId: string }[] },
  project: Pick<ProjectDocument, 'costBookIds'> | null | undefined,
): string[] {
  return estimate.books.length
    ? estimate.books.map((book) => book.bookId)
    : [...(project?.costBookIds ?? [])]
}

/**
 * The books a project's new estimate starts priced from: the cost books it names, then those of its
 * takeoff templates, whose assemblies price its conditions: its crews want their rates.
 */
export function newEstimateBookIds(
  project: Pick<ProjectDocument, 'costBookIds' | 'takeoffTemplates'>,
): string[] {
  const picks = (project.takeoffTemplates ?? []).map((pick) => pick.bookId)
  return [...new Set([...(project.costBookIds ?? []), ...picks])]
}

/** `books` with the project's own (`costBookIds`, in its order) first: the pickers' order. */
export function projectBooksFirst<T extends { documentId: string }>(
  books: readonly T[],
  project: Pick<ProjectDocument, 'costBookIds'> | null | undefined,
): T[] {
  const own = projectCostBooks(books, project)
  if (own.length === books.length) return own
  return [...own, ...books.filter((book) => !own.includes(book))]
}
