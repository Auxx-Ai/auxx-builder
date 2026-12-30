/**
 * The errors of the project's Home records (`records.ts`), as the project document checks them
 * (`projectDocumentErrors`): exact keys, ids unique per list, each list absent when empty.
 */
import {
  isFiniteNumber,
  isNonBlankText,
  isOneOf,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../model/validation'
import {
  CONTACT_ROLES,
  type JobRecord,
  PROJECT_STATUSES,
  type LegacyProjectContact,
  type ProjectContactPick,
  type ProjectFile,
  type ProjectNote,
  type ProjectScopeItem,
  SCOPE_KINDS,
} from './records'
import type { ProjectTeamMember } from './team'

const SCOPE_ITEM_KEYS = keysOf<ProjectScopeItem>()([
  'id',
  'kind',
  'text',
  'order',
  'source',
  'drawing',
])
const NOTE_KEYS = keysOf<ProjectNote>()(['id', 'text', 'at', 'author', 'pin'])
const LEGACY_CONTACT_KEYS = keysOf<LegacyProjectContact>()([
  'id',
  'company',
  'person',
  'role',
  'email',
  'phone',
])
const TEAM_KEYS = keysOf<ProjectTeamMember>()(['id', 'name', 'email', 'userId', 'jobRole'])
const PICK_KEYS = keysOf<ProjectContactPick>()(['id', 'companyId', 'personIds', 'role'])
const FILE_KEYS = keysOf<ProjectFile>()(['id', 'name', 'assetId', 'url', 'addedAt', 'note'])
const JOB_KEYS = keysOf<JobRecord>()([
  'number',
  'name',
  'estimateId',
  'axisId',
  'asOf',
  'complete',
  'measures',
  'rows',
  'codeMap',
  'categoryMap',
  'imports',
  'note',
])
const ROW_KEYS = keysOf<JobRecord['rows'][number]>()([
  'id',
  'code',
  'description',
  'category',
  'hours',
  'cost',
  'quantity',
  'unit',
])

const optionalText = (value: unknown): boolean => value === undefined || isNonBlankText(value)
const optionalString = (value: unknown): boolean => value === undefined || typeof value === 'string'

/** Whether `value` is a drawing reference: a set, a PDF and optionally a page (and `extra` keys). */
function isDrawingRef(value: unknown, extra: readonly string[] = []): boolean {
  return (
    isPlainObject(value) &&
    !unsupportedKeys(value, ['setId', 'documentId', 'pageId', ...extra]).length &&
    isSafeId(value.setId) &&
    isSafeId(value.documentId) &&
    (value.pageId === undefined || isSafeId(value.pageId))
  )
}

/**
 * The errors of one list of records: absent is valid, else a list of at least one, each an object
 * with exact keys and an id once; `check` adds a record's own errors.
 */
function listErrors(
  value: unknown,
  label: string,
  noun: string,
  keys: readonly string[],
  check: (record: Record<string, unknown>, where: string, errors: string[]) => void,
): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || !value.length)
    return [`A project’s ${label} must be a list of at least one, or absent.`]
  const errors: string[] = []
  const ids = new Set<string>()
  for (const [index, record] of value.entries()) {
    const where = `Project ${noun} ${index + 1}`
    if (!isPlainObject(record)) {
      errors.push(`${where} must be an object.`)
      continue
    }
    if (unsupportedKeys(record, keys).length) errors.push(`${where} has unsupported fields.`)
    if (!isSafeId(record.id)) errors.push(`${where} needs a valid id.`)
    else if (ids.has(record.id)) errors.push(`${where} repeats the id “${record.id}”.`)
    else ids.add(record.id)
    check(record, where, errors)
  }
  return errors
}

/** The errors of a project's `status` (absent is valid). */
export function projectStatusErrors(value: unknown): string[] {
  return value === undefined || isOneOf(PROJECT_STATUSES, value)
    ? []
    : ['A project’s status must be bidding, awarded, in progress or closed.']
}

/** The errors of a project's `scope` (H15). */
export function projectScopeErrors(value: unknown): string[] {
  return listErrors(value, 'scope', 'scope item', SCOPE_ITEM_KEYS, (item, where, errors) => {
    if (!isOneOf(SCOPE_KINDS, item.kind))
      errors.push(
        `${where} must be an inclusion, an exclusion, a qualification or a clarification.`,
      )
    if (!isNonBlankText(item.text)) errors.push(`${where} needs a text.`)
    if (!isFiniteNumber(item.order)) errors.push(`${where} needs an order.`)
    const source = item.source
    if (
      source !== undefined &&
      (!isPlainObject(source) ||
        unsupportedKeys(source, ['checklistItemId']).length ||
        !isNonBlankText(source.checklistItemId))
    )
      errors.push(`${where}’s source must name a checklist item.`)
    if (item.drawing !== undefined && !isDrawingRef(item.drawing))
      errors.push(`${where}’s drawing needs a set, a document and optionally a page.`)
  })
}

/** The errors of a project's `notes` (H7). */
export function projectNotesErrors(value: unknown): string[] {
  return listErrors(value, 'notes', 'note', NOTE_KEYS, (note, where, errors) => {
    if (!isNonBlankText(note.text)) errors.push(`${where} needs a text.`)
    if (!isNonBlankText(note.at)) errors.push(`${where} needs the time it was written.`)
    if (!optionalText(note.author)) errors.push(`${where}’s author must be a name or absent.`)
    if (note.pin !== undefined && !isNotePin(note.pin))
      errors.push(`${where} must be pinned to a sheet, a condition or an estimate line, or not.`)
  })
}

function isNotePin(pin: unknown): boolean {
  if (!isPlainObject(pin)) return false
  if (pin.setId !== undefined)
    return isDrawingRef(pin, ['region']) && (pin.region === undefined || isSafeId(pin.region))
  if (pin.conditionId !== undefined)
    return !unsupportedKeys(pin, ['conditionId']).length && isSafeId(pin.conditionId)
  return (
    !unsupportedKeys(pin, ['estimateId', 'lineId']).length &&
    isSafeId(pin.estimateId) &&
    (pin.lineId === undefined || isSafeId(pin.lineId))
  )
}

/**
 * The errors of a project's `team` (project schema 29, PA1, PA2; `./team.ts`): rows with an id
 * once, a name, and optionally an email, an account (each account once) and a job role, all filled
 * in. Names may repeat (two people of one name, told apart by email).
 */
export function projectTeamErrors(value: unknown): string[] {
  const accounts = new Set<string>()
  return listErrors(value, 'team', 'team member', TEAM_KEYS, (member, where, errors) => {
    if (!isNonBlankText(member.name)) errors.push(`${where} needs a name.`)
    for (const key of ['email', 'jobRole'] as const)
      if (!optionalText(member[key])) errors.push(`${where}’s ${key} must be filled in or absent.`)
    if (member.userId !== undefined) {
      if (!isSafeId(member.userId)) errors.push(`${where} needs a valid account id.`)
      else if (accounts.has(member.userId))
        errors.push(`${where} repeats the account “${member.userId}”.`)
      else accounts.add(member.userId)
    }
  })
}

/** The errors of a project's `contacts`, picks of the Company directory (H25, project schema 15). */
export function projectContactsErrors(value: unknown): string[] {
  return listErrors(value, 'contacts', 'contact', PICK_KEYS, (pick, where, errors) => {
    if (!isSafeId(pick.companyId)) errors.push(`${where} needs a company.`)
    if (!isOneOf(CONTACT_ROLES, pick.role))
      errors.push(
        `${where} must be a client, GC, architect, engineer, owner, subcontractor or other.`,
      )
    const people = pick.personIds
    if (
      people !== undefined &&
      (!Array.isArray(people) ||
        !people.length ||
        !people.every((id) => isSafeId(id)) ||
        new Set(people).size !== people.length)
    )
      errors.push(`${where}’s people must be a list of at least one, each once, or absent.`)
  })
}

/**
 * The errors of a project's `legacyContacts`: contacts as project schema 14 kept them (H19), read
 * from `contacts` until `migrateProjectContacts` moves them into the directory.
 */
export function legacyProjectContactsErrors(value: unknown): string[] {
  return listErrors(
    value,
    'legacy contacts',
    'contact',
    LEGACY_CONTACT_KEYS,
    (contact, where, errors) => {
      if (!isNonBlankText(contact.company)) errors.push(`${where} needs a company.`)
      if (!isOneOf(CONTACT_ROLES, contact.role))
        errors.push(
          `${where} must be a client, GC, architect, engineer, owner, subcontractor or other.`,
        )
      for (const key of ['person', 'email', 'phone'] as const)
        if (!optionalText(contact[key]))
          errors.push(`${where}’s ${key} must be filled in or absent.`)
    },
  )
}

/** The errors of a project's `files` (H20). */
export function projectFilesErrors(value: unknown): string[] {
  return listErrors(value, 'files', 'file', FILE_KEYS, (file, where, errors) => {
    if (!isNonBlankText(file.name)) errors.push(`${where} needs a name.`)
    if (file.assetId !== undefined && !isSafeId(file.assetId))
      errors.push(`${where} needs a valid asset id.`)
    if (!optionalText(file.url)) errors.push(`${where}’s URL must be filled in or absent.`)
    if ((file.assetId === undefined) === (file.url === undefined))
      errors.push(`${where} needs a file or a URL.`)
    if (!isNonBlankText(file.addedAt)) errors.push(`${where} needs the time it was added.`)
    if (!optionalString(file.note)) errors.push(`${where}’s note must be text.`)
  })
}

/** The errors of a project's `job` (absent is valid), the checks of the estimate's `job` (`ES-J`). */
export function jobRecordErrors(value: unknown, where = 'A project’s job'): string[] {
  if (value === undefined) return []
  if (!isPlainObject(value)) return [`${where} must be an object.`]
  const errors: string[] = []
  if (unsupportedKeys(value, JOB_KEYS).length) errors.push(`${where} has unsupported fields.`)
  for (const key of ['number', 'name', 'asOf'] as const)
    if (!optionalText(value[key])) errors.push(`${where}’s ${key} must be filled in or absent.`)
  if (value.axisId !== undefined && !isSafeId(value.axisId))
    errors.push(`${where} needs a valid axis id.`)
  if (value.estimateId !== undefined && !isSafeId(value.estimateId))
    errors.push(`${where} needs a valid estimate id.`)
  if (value.complete !== undefined && typeof value.complete !== 'boolean')
    errors.push(`${where}’s complete must be true or false.`)
  if (!optionalString(value.note)) errors.push(`${where}’s note must be text.`)
  if (value.measures !== undefined) {
    const measures = value.measures
    const ok =
      Array.isArray(measures) &&
      measures.length > 0 &&
      measures.every(
        (measure) =>
          isPlainObject(measure) &&
          !unsupportedKeys(measure, ['name', 'value', 'unit']).length &&
          isNonBlankText(measure.name) &&
          isNonBlankText(measure.unit) &&
          isFiniteNumber(measure.value),
      ) &&
      new Set(measures.map((measure: { name: string }) => measure.name)).size === measures.length
    if (!ok) errors.push(`${where}’s measures must be a name, a value and a unit each, names once.`)
  }
  if (!Array.isArray(value.rows)) errors.push(`${where} needs a list of rows.`)
  else {
    const ids = new Set<string>()
    for (const [index, row] of value.rows.entries()) {
      const at = `${where}’s row ${index + 1}`
      if (
        !isPlainObject(row) ||
        unsupportedKeys(row, ROW_KEYS).length ||
        !isSafeId(row.id) ||
        !isNonBlankText(row.code) ||
        !isFiniteNumber(row.cost) ||
        !optionalString(row.description) ||
        !optionalText(row.category) ||
        !optionalText(row.unit) ||
        (row.hours !== undefined && !isFiniteNumber(row.hours)) ||
        (row.quantity !== undefined && !isFiniteNumber(row.quantity))
      ) {
        errors.push(`${at} needs an id, a code and a cost, with optional numbers and texts.`)
        continue
      }
      if (ids.has(row.id as string)) errors.push(`${at} repeats the id “${row.id}”.`)
      ids.add(row.id as string)
    }
  }
  const maps = [
    ['codeMap', 'code', 'code map'],
    ['categoryMap', 'category', 'category map'],
  ] as const
  for (const [key, target, label] of maps) {
    const map = value[key]
    const ok =
      Array.isArray(map) &&
      map.every(
        (entry) =>
          isPlainObject(entry) &&
          !unsupportedKeys(entry, ['actual', target]).length &&
          isNonBlankText(entry.actual) &&
          (entry[target] === null || isNonBlankText(entry[target])),
      ) &&
      new Set(map.map((entry: { actual: string }) => entry.actual)).size === map.length
    if (!ok) errors.push(`${where}’s ${label} must map each actual once.`)
  }
  const imports = value.imports
  if (
    !Array.isArray(imports) ||
    !imports.every(
      (entry) =>
        isPlainObject(entry) &&
        !unsupportedKeys(entry, ['fileName', 'at', 'rows']).length &&
        isNonBlankText(entry.fileName) &&
        isNonBlankText(entry.at) &&
        isFiniteNumber(entry.rows) &&
        entry.rows >= 0,
    )
  )
    errors.push(`${where}’s imports must be a file name, a time and a row count each.`)
  return errors
}
