/**
 * The project's Home records (H20 and Notes): status, scope items, notes, contacts, files and the
 * job, saved on the project document (project schema 14, `src/persistence/project-document.ts`;
 * contacts as picks of the Company directory since project schema 15), plus the estimate's scope
 * overrides (estimate schema 13, `src/estimator/model/estimate.ts`).
 *
 * Kept outside `src/persistence` and `src/estimator` because both read these shapes and neither may
 * import the other: the library validates the project, the Estimator's core prices and reports from
 * the job and the scope. Pure; imports nothing of `src/` but the shared validation predicates.
 */

/**
 * The project's status (H8): Bidding until a bid is Won, then Awarded (both derived when absent,
 * `deriveStatus`); In progress and Closed set by hand.
 */
export const PROJECT_STATUSES = ['bidding', 'awarded', 'inProgress', 'closed'] as const
export type ProjectStatus = (typeof PROJECT_STATUSES)[number]

/** A scope item's kind, the kinds of an estimate's scope notes. */
export const SCOPE_KINDS = ['inclusion', 'exclusion', 'qualification', 'clarification'] as const
export type ScopeKind = (typeof SCOPE_KINDS)[number]

/** A drawing a record is tied to: a PDF of a project, optionally one page. */
export interface DrawingRef {
  setId: string
  documentId: string
  pageId?: string
}

/**
 * A project scope item (H15): every bid of the project shows it live; an estimate may turn it off
 * or reword it (`ScopeOverride`). `source` ties it to a checklist item set to Assumed (a
 * qualification) or Excluded (an exclusion), which keeps it in step.
 */
export interface ProjectScopeItem {
  id: string
  kind: ScopeKind
  text: string
  /** The item's place among the project's: a fractional key, as `Line.order`. */
  order: number
  source?: { checklistItemId: string }
  drawing?: DrawingRef
}

/** An estimate's change to one project scope item (H15): turned off, reworded, or both. */
export interface ScopeOverride {
  itemId: string
  off?: boolean
  /** The estimate's wording of the item; absent: the project's. */
  text?: string
}

/** Where a note is pinned (H7): a sheet (optionally a region of it), a condition or an estimate line. */
export type ProjectNotePin =
  | (DrawingRef & {
      /** The id of a region on the page. */
      region?: string
    })
  | { conditionId: string }
  | { estimateId: string; lineId?: string }

/** A free-form, dated note about the job (H7). */
export interface ProjectNote {
  id: string
  text: string
  /** ISO 8601: when it was written. */
  at: string
  author?: string
  pin?: ProjectNotePin
}

/** A contact's role on the project (H19; since H25 the pick's, per project). */
export const CONTACT_ROLES = [
  'client',
  'gc',
  'architect',
  'engineer',
  'owner',
  'subcontractor',
  'other',
] as const
export type ContactRole = (typeof CONTACT_ROLES)[number]

/**
 * A company of the Company directory picked for the project (project schema 15): the company
 * (`DirectoryCompany.id`, `src/directory`), optionally which of its people are on this job
 * (`DirectoryPerson.id`s, present only with at least one), and its role on this project. A company
 * may be picked more than once (GC and Owner). A pick whose company or person the directory no
 * longer has is kept and shown as missing. An estimate's `info.bidTo` names a pick's `id`.
 */
export interface ProjectContactPick {
  id: string
  companyId: string
  personIds?: string[]
  role: ContactRole
}

/**
 * A company (and optionally a person at it) on the project as project schema 14 kept it (H19).
 * Since schema 15 such contacts are read into `legacyContacts`, until `migrateProjectContacts`
 * (`src/persistence/project-contacts.ts`) moves them into the directory as picks with the same ids.
 */
export interface LegacyProjectContact {
  id: string
  company: string
  person?: string
  role: ContactRole
  email?: string
  phone?: string
}

/** A file of the project (H20): an asset in the library or a link, exactly one of them. */
export interface ProjectFile {
  id: string
  name: string
  assetId?: string
  url?: string
  /** ISO 8601. */
  addedAt: string
  note?: string
}

/**
 * The job a won bid became (`ES-J`; since `PH-2` the project's): its number in accounting, the
 * actual costs imported from the job cost report (cost code, category, hours, $, quantity
 * installed) and how they map onto the estimate's codes of one axis (the job cost phase) and its
 * cost categories. The estimated-vs-actual report and "Build rate table from actuals" read it;
 * nothing in the estimate's pricing does.
 */
export interface JobRecord {
  /** The job's number in accounting ("24-117"). */
  number?: string
  /** Its name when it differs from the project's. */
  name?: string
  /**
   * The project's job only: the estimate whose won bid it is, when the project has several bids
   * (absent: the project's Won one).
   */
  estimateId?: string
  /** The axis the actual cost codes map to (a `jobCostPhase` axis by default). */
  axisId?: string
  /** The date of the cost report the actuals are as of (YYYY-MM-DD). */
  asOf?: string
  /** The job is finished: its actuals are final. */
  complete?: boolean
  /** Measures as built (SFED, SF of SOG and mat, CY), over the estimate's own for history. */
  measures?: { name: string; value: number; unit: string }[]
  rows: ActualRow[]
  /** An actual cost code and the estimate's code it counts under (null: left out). */
  codeMap: { actual: string; code: string | null }[]
  /** An actual category ("L", "Labor", "1") and the estimate's cost category (null: left out). */
  categoryMap: { actual: string; category: string | null }[]
  /** The files the rows came from, newest last. */
  imports: { fileName: string; at: string; rows: number }[]
  note?: string
}

/** One row of a job cost report: a cost code's actuals in one category. */
export interface ActualRow {
  id: string
  /** The accounting cost code ("03-310"). */
  code: string
  description?: string
  /** The accounting category as the report writes it. */
  category?: string
  hours?: number
  cost: number
  /** Quantity installed. */
  quantity?: number
  unit?: string
}

/** One entry of a resolved scope list (`resolveScope`). */
export interface ResolvedScopeEntry<N> {
  id: string
  kind: ScopeKind
  /** The text shown: the estimate's rewording over the project's. */
  text: string
  /** `project`: a project item (`item`); `estimate`: the estimate's own note (`note`). */
  origin: 'project' | 'estimate'
  /** A project item the estimate turned off (listed only with `includeOff`). */
  off: boolean
  /** A project item the estimate reworded. */
  reworded: boolean
  item?: ProjectScopeItem
  note?: N
}

const byOrder = <T extends { order: number; id: string }>(a: T, b: T): number =>
  a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/**
 * The scope a bid shows (H15): the project's items in order with the estimate's overrides applied,
 * then the estimate's own notes in order. Items turned off are left out unless `includeOff` (the
 * estimate's scope section lists them with Off). Overrides of items the project no longer has are
 * ignored. An estimate outside a project passes `project` null and gets its own notes.
 */
export function resolveScope<
  N extends { id: string; kind: ScopeKind; text: string; order: number },
>(
  project: { scope?: readonly ProjectScopeItem[] } | null | undefined,
  estimate: { scope: readonly N[]; scopeOverrides?: readonly ScopeOverride[] },
  options: { includeOff?: boolean } = {},
): ResolvedScopeEntry<N>[] {
  const overrides = new Map((estimate.scopeOverrides ?? []).map((entry) => [entry.itemId, entry]))
  const out: ResolvedScopeEntry<N>[] = []
  for (const item of [...(project?.scope ?? [])].sort(byOrder)) {
    const override = overrides.get(item.id)
    const off = !!override?.off
    if (off && !options.includeOff) continue
    const reworded = override?.text !== undefined && override.text.trim() !== ''
    out.push({
      id: item.id,
      kind: item.kind,
      text: reworded ? (override?.text as string) : item.text,
      origin: 'project',
      off,
      reworded,
      item,
    })
  }
  for (const note of [...estimate.scope].sort(byOrder))
    out.push({
      id: note.id,
      kind: note.kind,
      text: note.text,
      origin: 'estimate',
      off: false,
      reworded: false,
      note,
    })
  return out
}

/**
 * The project's status (H8): the one set by hand when there is one; else Closed when the job is
 * complete, Awarded when one of the bids' outcomes is Won (or the project has a job), Bidding
 * otherwise. `outcomes` are the project's estimates' outcome states, absent for none.
 */
export function deriveStatus(
  project: { status?: ProjectStatus; job?: Pick<JobRecord, 'complete'> },
  outcomes: readonly (string | { state: string } | null | undefined)[] = [],
): ProjectStatus {
  if (project.status) return project.status
  if (project.job?.complete) return 'closed'
  const won = outcomes.some(
    (outcome) => (typeof outcome === 'string' ? outcome : outcome?.state) === 'won',
  )
  return won || project.job ? 'awarded' : 'bidding'
}

/** A fractional `order` after every one of `records` (1 for the first). */
export const orderAfter = (records: readonly { order: number }[]): number =>
  records.reduce((max, record) => Math.max(max, record.order), 0) + 1
