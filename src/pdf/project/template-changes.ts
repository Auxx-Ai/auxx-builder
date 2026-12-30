/**
 * Template changes on a project. What differs between the books the project picked and its own copy
 * is listed with its $ effect per bid (`src/takeoff/template-changes.ts`, `templateChangeEffect`).
 * Accepting writes the project's copy, its conditions and the picks' revisions as one step of the
 * project's history.
 *
 * **A bid moves by the road it always did.** Nothing here writes an estimate. The project's setup is
 * a bid's source, so an accepted change is a source change (`sync.ts`): a Live bid takes it on
 * arrival, in a step of its own history with the cause `source`, and a Frozen one queues it in
 * Review. An undo puts the setup back and the same road brings a Live bid back and empties the
 * queue. A closed Live bid is read at once (`autoBind`, which writes it only with no tab open); a
 * closed member PDF holds its saved copy until it is next opened, and a bid reading it moves then.
 *
 * **The project follows the book (WB73, narrowing WB14).** `followBook` takes every family change as
 * one step, with no one asking, and what it took and each bid's $ effect come back for the message.
 * It asks nothing of the bids' state, since each answers for itself by the road above: the only way
 * an update can stand in an Issued bid's Source changes is through the project's copy, and an Issued
 * (Frozen) bid does not change on that road. A condition's own value stays: it is
 * `familyOverrides` or its own `fieldDefaults`, which a family's change does not touch (WB69). No bid
 * is made (`make: false`): a project with no bid stays one. A family's change takes its setup and
 * its field defaults (F4, F5 level 6) as one: `src/takeoff/template-changes.ts` compares the setup
 * and this file the defaults, under one key.
 *
 * **Fields are offered, never followed (F15).** The project holds linked copies of the book's
 * fields (`PdfField.templateLink`, each choice the book's id in `templateId`) and may edit them. A
 * book change to a field is listed aspect by aspect, so a person takes what they want and keeps the
 * rest of the copy as the project made it: its name; its settings (kind, unit, quantity, several,
 * applies to, the drawing reads it, split rows, required); its Used by (the book's families by
 * their linked folders, TK28); its default; per choice, its being added, its name, colour, Used by
 * (U2) and what it brings (F7); its work item (Priced by, Split lines by, Cost under, one change
 * "Work item changed", or gone where the book's field lost it); a choice or a field gone from the
 * book (the copy stays as the project's own, unlinked, so no value held of it is lost); and a book
 * field the project has no copy of. The project saves no base, so the revision is the gate, as for
 * families: these are listed only once the book has moved on from the revision last accepted, and
 * the revision moves only once none is left. A project's own edit made since then reads as a change
 * and is kept unless accepted. Apply brings a new field's default and what a new choice brings on
 * every project, so neither is offered afterwards as a change. One exception (WE44): a work item
 * edit made from this project's own takeoff sheet is taken by this project with the follow
 * (`followBook`'s `also`), the changes of the fields it touched only; other projects on the book
 * are offered it.
 *
 * **Totals are offered the same way, and hold no revision.** A total moves no price, so a total's
 * change neither holds the revision back nor needs it to tell a project's own edit from the book's:
 * each copy keeps what the book said when last taken (`fromBook`), and an aspect (name, formula,
 * unit, shown) is listed only where the book's differs from that. So a project's own edit reads as
 * nothing and stays until a book's change of that aspect is taken. A book's new total is listed
 * once the book moved on, and one the book removed stays as the project's own, unlinked, once
 * taken.
 *
 * What it does not reach. A change a person undid stays undone until a reload, which is as long as
 * Undo lasts.
 */
import { isFieldNames } from '../model/field'
import type { TakeoffTemplateField } from '../../takeoff/contract/fields'
import { reviseProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import type { SetEditor } from '../../persistence/set-editor'
import type {
  TakeoffBookFollow,
  TakeoffTemplateBidEffect,
  TakeoffTemplateChangeList,
  TakeoffTemplateChangeRow,
} from '../../platform/project-mode'
import type {
  EstimateBookCopies,
  EstimateLinkBook,
  EstimateLinkSource,
  EstimateTemplateEffects,
} from '../../shell/estimate-link'
import type { TakeoffBookTemplate, TakeoffTemplateFamily } from '../../takeoff/contract/template'
import {
  type TemplateChange,
  type TemplateCopyFamily,
  templateChanges,
  withTemplateChanges,
} from '../../takeoff/template-changes'
import { applyConditionFamilies } from '../model/condition-family'
import { applyDrawFrom } from '../model/condition-inputs'
import type { PdfDocument } from '../model/document'
import { freeName } from '../model/names'
import type {
  PdfField,
  PdfFieldChoice,
  PdfFieldDefault,
  PdfFieldDefaults,
  PdfRowsVariable,
  PdfFieldValue,
  PdfFieldPlaceValues,
} from '../model/field'
import { isFieldFormula } from '../model/field'
import type { PdfConditionFamily, PdfTakeoffFolder } from '../model/takeoff'
import type { PdfCondition } from '../model/takeoff-tree'
import type {
  ProjectTakeoffTotal,
  TakeoffTotalFromBook,
} from '../../project-records/takeoff-totals'
import {
  familyOf,
  fieldMapOf,
  projectChoiceOf,
  projectFieldOf,
  type ProjectFieldRefs,
  projectWorkItemOf,
  projectTotalFromBook,
  projectVariablesOf,
  withBookTotals,
} from './apply-takeoff-template'
import { projectTakeoffErrors, projectTakeoffOf } from './takeoff-setup'
import type { TemplateWhatIf } from './template-what-if'

/** Effects per change are read past this many changes only as "not known"; the total always. */
export const TEMPLATE_EFFECT_LIMIT = 12

const ACCEPT_LABEL = 'Accept template change'
const ALL = 'all'

type Link = Pick<
  EstimateLinkSource,
  'takeoffBookTemplate' | 'books' | 'takeoffTemplateEffects' | 'autoBind'
>

export interface TemplateChangesRun {
  editor: Pick<SetEditor, 'read' | 'edit' | 'undo' | 'nextStep'>
  link(): Promise<Link> | null
  /** Absent (a runner with no sheets lent): changes are listed, their effects not known. */
  whatIf?: TemplateWhatIf
}

/** A picked book as read, with the names of its records. */
export interface PickedTemplate {
  book: TakeoffBookTemplate
  accepted: string
  labels: Pick<EstimateLinkBook, 'assemblies' | 'items'>
}

const asCopy = (family: PdfConditionFamily | undefined) => family as TemplateCopyFamily | undefined

const fold = (text: string) => text.trim().toLowerCase()

/** Structural equality of saved values; absent and `undefined` are equal, key order is not read. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) {
    const other = b as unknown[]
    return a.length === other.length && a.every((entry, at) => same(entry, other[at]))
  }
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  for (const key of new Set([...Object.keys(x), ...Object.keys(y)]))
    if (!same(x[key], y[key])) return false
  return true
}

/** Two id lists as one set: order and repeats are not read; absent and empty are equal. */
const sameIds = (a: readonly string[] | undefined, b: readonly string[] | undefined) =>
  same([...new Set(a ?? [])].sort(), [...new Set(b ?? [])].sort())

/** What the project's copy holds of the picked books, as accepting changes it. */
interface CopyState {
  fields: readonly PdfField[]
  folders: readonly PdfTakeoffFolder[]
  conditions: readonly PdfCondition[]
  totals: readonly ProjectTakeoffTotal[]
}

/** One change this file finds (fields, a family's defaults), and how it is written. */
interface Found {
  change: TemplateChange
  /** Listed only once the book moved on from the revision accepted, and holds the revision back. */
  gated: boolean
  write(state: CopyState): CopyState
}

const isLinkedTo = (
  held: { templateLink?: { bookId: string; templateId: string } },
  bookId: string,
  templateId?: string,
) =>
  held.templateLink?.bookId === bookId &&
  (templateId === undefined || held.templateLink.templateId === templateId)

/** How a project's copy of `book` finds the book's fields and families (`projectFieldOf`). */
const refsOf = (book: TakeoffBookTemplate, state: CopyState): ProjectFieldRefs => ({
  fields: fieldMapOf(state.fields, book.bookId),
  folder: (id) => state.folders.find((folder) => isLinkedTo(folder, book.bookId, id))?.id,
})

/** A value in words, for a change's "what". */
function valueText(value: PdfFieldValue | undefined): string {
  if (value === undefined) return 'none'
  if (isFieldNames(value)) return value.join(', ')
  // OP35: rows travel with their field; the notice says how many.
  if (Array.isArray(value)) return `${value.length} ${value.length === 1 ? 'row' : 'rows'}`
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  return String(value)
}

const defaultText = (value: PdfFieldDefault | undefined) =>
  !value ? 'none' : value.kind === 'formula' ? `= ${value.text}` : valueText(value.value)

/** `held` with key `key` set to `value`, or without it (undefined). */
function withKey<T extends object>(held: T, key: string, value: unknown): T {
  const next = { ...held } as Record<string, unknown>
  if (value === undefined) delete next[key]
  else next[key] = structuredClone(value)
  return next as T
}

/** `state` with field `id` through `change`. */
const withField = (state: CopyState, id: string, change: (field: PdfField) => PdfField) => ({
  ...state,
  fields: state.fields.map((field) => (field.id === id ? change(field) : field)),
})

/** `value` of a choice field with choice `from` named `to`. */
function renamedValue(value: PdfFieldValue, from: string, to: string): PdfFieldValue {
  if (typeof value === 'string') return fold(value) === fold(from) ? to : value
  if (isFieldNames(value)) return value.map((name) => (fold(name) === fold(from) ? to : name))
  return value
}

function renamedDefaults(
  defaults: PdfFieldDefaults | undefined,
  fieldId: string,
  from: string,
  to: string,
): PdfFieldDefaults | undefined {
  const held = defaults?.[fieldId]
  if (held?.kind !== 'constant') return defaults
  return { ...defaults, [fieldId]: { kind: 'constant', value: renamedValue(held.value, from, to) } }
}

/**
 * `state` with choice `from` of field `fieldId` named `to` wherever the project's setup holds it by
 * name (choice values are names, `PdfFieldValue`): the field's default, what choices bring of it,
 * the families' and the conditions' defaults.
 */
function withChoiceRenamed(state: CopyState, fieldId: string, from: string, to: string): CopyState {
  // TODO(takeoff-fields): values held by name in member PDFs (objects, items, edges, zones) do not
  // follow a choice renamed here; only the PDF side's rename (`editFieldMutation`) carries them.
  const fields = state.fields.map((field) => {
    let next = field
    if (field.id === fieldId && field.default?.kind === 'constant')
      next = {
        ...next,
        default: { kind: 'constant', value: renamedValue(field.default.value, from, to) },
      }
    if (!next.choices?.some((choice) => choice.brings?.[fieldId] !== undefined)) return next
    return {
      ...next,
      choices: next.choices.map((choice) =>
        choice.brings?.[fieldId] === undefined
          ? choice
          : {
              ...choice,
              brings: {
                ...choice.brings,
                [fieldId]: isFieldFormula(choice.brings[fieldId])
                  ? choice.brings[fieldId]
                  : renamedValue(choice.brings[fieldId] as PdfFieldValue, from, to),
              },
            },
      ),
    }
  })
  const folders = state.folders.map((folder) =>
    folder.family?.fieldDefaults?.[fieldId]
      ? {
          ...folder,
          family: {
            ...folder.family,
            fieldDefaults: renamedDefaults(folder.family.fieldDefaults, fieldId, from, to),
          },
        }
      : folder,
  )
  const conditions = state.conditions.map((type) =>
    type.fieldDefaults?.[fieldId]
      ? { ...type, fieldDefaults: renamedDefaults(type.fieldDefaults, fieldId, from, to) }
      : type,
  )
  return { ...state, fields, folders, conditions }
}

/**
 * F23: what the project's setup holds of field `fieldId` that a read-only field ignores: its values
 * by view and what choices bring of it, as `setFieldReadOnlyMutation` clears them.
 * TODO(field-formulas): values in member PDFs (by hand, on items, on zones) stay; the resolver skips
 * them, so they do nothing, but they stay saved until the field is edited there.
 */
function withReadOnlyCleared(state: CopyState, fieldId: string): CopyState {
  return {
    ...state,
    fields: state.fields.map((field) => {
      let next = field
      if (field.id === fieldId && field.byView) next = withKey(next, 'byView', undefined)
      if (!field.choices?.some((choice) => choice.brings?.[fieldId] !== undefined)) return next
      return {
        ...next,
        choices: field.choices.map((choice) => {
          if (choice.brings?.[fieldId] === undefined) return choice
          const { [fieldId]: _gone, ...brings } = choice.brings
          const { brings: _old, ...rest } = choice
          return Object.keys(brings).length ? { ...rest, brings } : rest
        }),
      }
    }),
  }
}

/** The settings of a field a book change offers as one (F15), with their labels. */
const FIELD_SETTINGS = [
  ['kind', 'Kind'],
  ['quantity', 'Measures'],
  ['unit', 'Unit'],
  ['several', 'Several values'],
  ['appliesTo', 'Applies to'],
  ['drawingReads', 'The drawing reads it'],
  ['readOnly', 'Read-only'],
  ['canVary', 'Can vary across an object'],
  ['splitRows', 'Split rows'],
  ['required', 'Required'],
] as const satisfies readonly (readonly [keyof PdfField, string])[]

/** A copy no longer in the book: it stays as the project's own, with no link to anything. */
function unlinked(field: PdfField): PdfField {
  const { templateLink: _link, ...rest } = field
  return rest.choices
    ? {
        ...rest,
        choices: rest.choices.map(({ templateId: _id, ...choice }) => choice),
      }
    : rest
}

/**
 * What book field `entry` makes of `copy`'s variables (OP35): the book's, each on the variable the copy
 * keeps for it, then the project's own and those the book no longer holds, as the project's. `changed`
 * names what differs; none: nothing to offer.
 */
function variablesOfBook(
  entry: TakeoffTemplateField,
  copy: PdfField,
): { variables: PdfRowsVariable[]; changed: string[] } {
  const held = copy.variables ?? []
  const fromBook = projectVariablesOf(
    entry,
    () => crypto.randomUUID(),
    (bookId) => held.find((variable) => variable.templateId === bookId)?.id,
    (bookVariableId, bookChoiceId) =>
      held
        .find((variable) => variable.templateId === bookVariableId)
        ?.choices?.find((choice) => choice.templateId === bookChoiceId)?.id,
  )
  const bookIds = new Set((entry.variables ?? []).map((variable) => variable.id))
  const own = held
    .filter((variable) => !variable.templateId || !bookIds.has(variable.templateId))
    .map((variable) => {
      if (!variable.templateId) return variable
      const { templateId: _, ...rest } = variable
      return rest
    })
  const changed = fromBook.flatMap((variable) => {
    const was = held.find((each) => each.id === variable.id)
    return !was || !same(was, variable) ? [variable.name] : []
  })
  for (const variable of held)
    if (variable.templateId && !bookIds.has(variable.templateId))
      changed.push(`${variable.name} (gone from the book)`)
  return { variables: [...fromBook, ...own], changed }
}

/** The changes to the project's copies of `picked`'s fields (F14, F15). */
function fieldFound(picked: PickedTemplate, state: CopyState): Found[] {
  const { book } = picked
  const moved = book.revision !== picked.accepted
  const found: Found[] = []
  const refs = refsOf(book, state)
  const folderName = (id: string) => state.folders.find((folder) => folder.id === id)?.name ?? id
  const fieldName = (id: string) => state.fields.find((field) => field.id === id)?.name ?? id
  const head = (kind: TemplateChange['kind'], what: string, id: string, name: string) => ({
    key: `template:${book.bookId}:${what}:${id}:${book.revision}`,
    bookId: book.bookId,
    bookName: book.bookName,
    bookRevision: book.revision,
    kind,
    templateId: id,
    name,
  })
  const push = (
    change: ReturnType<typeof head> & { what: string },
    gated: boolean,
    write: Found['write'],
  ) => {
    if (gated && !moved) return
    found.push({ change, gated, write })
  }
  const bookFields = book.template.fields ?? []
  const workItems: (() => void)[] = []

  for (const entry of bookFields) {
    const copy = refs.fields.field(entry.id)
    if (!copy) {
      push(
        { ...head('field', 'newField', entry.id, entry.name), what: 'New field' },
        true,
        (now) => {
          if (refsOf(book, now).fields.field(entry.id)) return now
          const taken = new Set(now.fields.map((field) => fold(field.name)))
          const made = projectFieldOf(
            entry,
            book,
            crypto.randomUUID(),
            now.fields.reduce((most, field) => Math.max(most, field.order + 1), 0),
            refsOf(book, now),
            () => crypto.randomUUID(),
          )
          if (taken.has(fold(made.name))) made.name = freeName(made.name, taken)
          return { ...now, fields: [...now.fields, made] }
        },
      )
      continue
    }
    const wanted = projectFieldOf(entry, book, copy.id, copy.order, refs, () => '')
    const id = copy.id
    const label = copy.name

    if (copy.name !== wanted.name)
      push(
        { ...head('field', 'fieldName', entry.id, label), what: `Name ${wanted.name}` },
        true,
        (now) => {
          const taken = new Set(
            now.fields.filter((field) => field.id !== id).map((field) => fold(field.name)),
          )
          const name = taken.has(fold(wanted.name)) ? freeName(wanted.name, taken) : wanted.name
          return withField(now, id, (field) => ({ ...field, name }))
        },
      )

    const settings = FIELD_SETTINGS.filter(([key]) => !same(copy[key], wanted[key]))
    if (settings.length) {
      const kindChanged = copy.kind !== wanted.kind
      push(
        {
          ...head('field', 'fieldSettings', entry.id, label),
          what: settings
            .map(([key, words]) =>
              key === 'readOnly' || key === 'canVary'
                ? `${words} ${wanted[key] ? 'on' : 'off'}`
                : `${words} ${valueText(wanted[key] as PdfFieldValue | undefined)}`,
            )
            .join(', '),
        },
        true,
        (now) => {
          const written = withField(now, id, (field) => {
            let next = field
            for (const [key] of settings) next = withKey(next, key, wanted[key])
            if (!kindChanged) return next
            // What it held no longer fits a new kind: the book's choices and default come with it.
            next = withKey(next, 'default', wanted.default)
            return withKey(
              next,
              'choices',
              entry.choices?.map((choice) =>
                projectChoiceOf(choice, book, refsOf(book, now), crypto.randomUUID()),
              ),
            )
          })
          return wanted.readOnly && !copy.readOnly ? withReadOnlyCleared(written, id) : written
        },
      )
    }

    // OP35: a Rows field's variables travel with it, offered as one change: what the book holds lands
    // on the variable the copy keeps for it (rows hold values by its id), and the project's own stay.
    if (wanted.kind === 'rows' && copy.kind === 'rows') {
      const { variables, changed } = variablesOfBook(entry, copy)
      if (changed.length)
        push(
          {
            ...head('field', 'fieldVariables', entry.id, label),
            what: `Variables ${changed.join(', ')}`,
          },
          true,
          (now) => withField(now, id, (field) => ({ ...field, variables })),
        )
    }

    if (!sameIds(copy.usedBy, wanted.usedBy))
      push(
        {
          ...head('field', 'fieldUsedBy', entry.id, label),
          what: wanted.usedBy?.length
            ? `Used by ${wanted.usedBy.map(folderName).join(', ')}`
            : 'Used by every family',
        },
        true,
        (now) => withField(now, id, (field) => withKey(field, 'usedBy', wanted.usedBy)),
      )

    if (!same(copy.default, wanted.default))
      push(
        {
          ...head('field', 'fieldDefault', entry.id, label),
          what: copy.default
            ? `Default ${defaultText(copy.default)} to ${defaultText(wanted.default)}`
            : `Default ${defaultText(wanted.default)}`,
        },
        true,
        (now) => withField(now, id, (field) => withKey(field, 'default', wanted.default)),
      )

    // WE6: the work item follows the book as one change, in the project's ids as accepted. Listed
    // after every field's other changes, so a host choice or a split field accepted with it is there.
    if (!same(copy.workItem, wanted.workItem))
      workItems.push(() =>
        push(
          {
            ...head('field', 'fieldWorkItem', entry.id, label),
            what: wanted.workItem ? 'Work item changed' : 'No longer a work item',
          },
          true,
          (now) =>
            withField(now, id, (field) =>
              withKey(
                field,
                'workItem',
                field.kind === 'number'
                  ? projectWorkItemOf(entry.workItem, book, refsOf(book, now).fields, id)
                  : undefined,
              ),
            ),
        ),
      )

    if (copy.kind !== 'choice' || wanted.kind !== 'choice') continue
    for (const choice of entry.choices ?? []) {
      const held = copy.choices?.find((candidate) => candidate.templateId === choice.id)
      const made = wanted.choices?.find((candidate) => candidate.templateId === choice.id)
      if (!made) continue
      const named = `${label} › ${held?.name ?? made.name}`
      const choiceHead = (what: string) => head('choice', what, choice.id, named)
      if (!held) {
        push({ ...choiceHead('choiceAdded'), what: 'Added' }, true, (now) =>
          withField(now, id, (field) => {
            const choices = field.choices ?? []
            if (choices.some((candidate) => candidate.templateId === choice.id)) return field
            // The project's own choice of that name becomes the copy of the book's.
            const own = choices.find(
              (candidate) => !candidate.templateId && fold(candidate.name) === fold(made.name),
            )
            return {
              ...field,
              choices: own
                ? choices.map((candidate) =>
                    candidate === own ? { ...candidate, templateId: choice.id } : candidate,
                  )
                : [...choices, { ...structuredClone(made), id: crypto.randomUUID() }],
            }
          }),
        )
        continue
      }
      const choiceWrite =
        (change: (current: PdfFieldChoice) => PdfFieldChoice): Found['write'] =>
        (now) =>
          withField(now, id, (field) => ({
            ...field,
            choices: field.choices?.map((candidate) =>
              candidate.templateId === choice.id ? change(candidate) : candidate,
            ),
          }))
      if (held.name !== made.name)
        push({ ...choiceHead('choiceName'), what: `Name ${made.name}` }, true, (now) => {
          const current = refsOf(book, now)
            .fields.field(entry.id)
            ?.choices?.find((candidate) => candidate.templateId === choice.id)
          if (!current) return now
          const renamed = choiceWrite((candidate) => ({ ...candidate, name: made.name }))(now)
          return withChoiceRenamed(renamed, id, current.name, made.name)
        })
      if (!same(held.color, made.color) || !same(held.fillPattern, made.fillPattern))
        push(
          { ...choiceHead('choiceLook'), what: made.color ? `Color ${made.color}` : 'No color' },
          true,
          choiceWrite((candidate) => withKey(candidate, 'color', made.color)),
        )
      if (!sameIds(held.usedBy, made.usedBy))
        push(
          {
            ...choiceHead('choiceUsedBy'),
            what: made.usedBy?.length
              ? `Used by ${made.usedBy.map(folderName).join(', ')}`
              : 'Used by every family that uses the field',
          },
          true,
          choiceWrite((candidate) => withKey(candidate, 'usedBy', made.usedBy)),
        )
      if (!same(held.brings, made.brings)) {
        const brings: PdfFieldPlaceValues = made.brings ?? {}
        push(
          {
            ...choiceHead('choiceBrings'),
            what: Object.keys(brings).length
              ? Object.entries(brings)
                  .map(
                    ([key, value]) =>
                      `${fieldName(key)} ${isFieldFormula(value) ? `= ${value.text}` : valueText(value)}`,
                  )
                  .join(', ')
              : 'Brings nothing',
          },
          true,
          choiceWrite((candidate) => withKey(candidate, 'brings', made.brings)),
        )
      }
    }
    const kept = new Set((entry.choices ?? []).map((choice) => choice.id))
    for (const held of copy.choices ?? [])
      if (held.templateId && !kept.has(held.templateId))
        push(
          {
            ...head('choice', 'choiceGone', held.templateId, `${label} › ${held.name}`),
            what: 'No longer in the book: stays as this project’s own',
          },
          true,
          (now) =>
            withField(now, id, (field) => ({
              ...field,
              choices: field.choices?.map((candidate) => {
                if (candidate.templateId !== held.templateId) return candidate
                const { templateId: _id, ...rest } = candidate
                return rest
              }),
            })),
        )
  }

  const inBook = new Set(bookFields.map((field) => field.id))
  for (const copy of state.fields)
    if (isLinkedTo(copy, book.bookId) && !inBook.has(copy.templateLink!.templateId))
      push(
        {
          ...head('field', 'fieldGone', copy.templateLink!.templateId, copy.name),
          what: 'No longer in the book: stays as this project’s own',
        },
        true,
        (now) => withField(now, copy.id, unlinked),
      )
  for (const list of workItems) list()
  return found
}

/** What a total's copy and its book may differ in, and what taking it writes. */
const TOTAL_ASPECTS = [
  ['totalName', (from: TakeoffTotalFromBook) => from.name, ['name']],
  // By text: a badge coming to find what it names changes nothing a person reads.
  ['totalFormula', (from: TakeoffTotalFromBook) => from.formula, ['formula', 'refs']],
  ['totalUnit', (from: TakeoffTotalFromBook) => from.unit, ['unit']],
  ['totalShown', (from: TakeoffTotalFromBook) => from.shown, ['shown']],
] as const

const totalChangeWords = (key: (typeof TOTAL_ASPECTS)[number][0], next: TakeoffTotalFromBook) =>
  key === 'totalName'
    ? `Name ${next.name}`
    : key === 'totalFormula'
      ? `Formula ${next.formula}`
      : key === 'totalUnit'
        ? `Unit ${next.unit ?? 'by its kind'}`
        : next.shown
          ? 'Shown on the Summary'
          : 'Left off the Summary'

/**
 * The changes to the project's copies of `picked`'s totals. `gated` is false for all, since none holds
 * the revision; a new total is listed only once the book moved on, so a copy the project deleted stays
 * gone until the book changes again.
 */
function totalFound(picked: PickedTemplate, state: CopyState): Found[] {
  const { book } = picked
  const moved = book.revision !== picked.accepted
  const refs = refsOf(book, state)
  const copyOf = (now: CopyState, id: string) =>
    now.totals.find((total) => isLinkedTo(total, book.bookId, id))
  const totalOf = (id: string) => copyOf(state, id)?.id
  const found: Found[] = []
  const head = (what: string, id: string, name: string) => ({
    key: `template:${book.bookId}:${what}:${id}:${book.revision}`,
    bookId: book.bookId,
    bookName: book.bookName,
    bookRevision: book.revision,
    kind: 'total' as const,
    templateId: id,
    name,
  })
  const inBook = book.template.summary.totals ?? []
  for (const entry of inBook) {
    const copy = copyOf(state, entry.id)
    if (!copy) {
      if (moved)
        found.push({
          change: { ...head('newTotal', entry.id, entry.name), what: 'New total' },
          gated: false,
          write: (now) => ({
            ...now,
            totals: withBookTotals(
              now.totals,
              {
                bookId: book.bookId,
                template: {
                  ...book.template,
                  summary: { ...book.template.summary, totals: [entry] },
                },
              },
              refsOf(book, now),
              () => crypto.randomUUID(),
            ),
          }),
        })
      continue
    }
    const wanted = projectTotalFromBook(entry, refs, totalOf)
    const base = copy.fromBook
    for (const [what, read, keys] of TOTAL_ASPECTS) {
      if (base && same(read(base), read(wanted))) continue
      // A copy with nothing recorded, and already saying what the book says, has nothing to take.
      if (!base && same(read(copy), read(wanted))) continue
      found.push({
        change: {
          ...head(what, entry.id, copy.name),
          what: totalChangeWords(what, wanted),
        },
        gated: false,
        write: (now) => ({
          ...now,
          totals: now.totals.map((total) => {
            if (!isLinkedTo(total, book.bookId, entry.id)) return total
            let next: ProjectTakeoffTotal = total
            for (const key of keys) next = withKey(next, key, wanted[key])
            if (what === 'totalName') {
              const taken = new Set(
                now.totals.filter((other) => other !== total).map((other) => fold(other.name)),
              )
              if (taken.has(fold(wanted.name))) next.name = freeName(wanted.name, taken)
            }
            const from: Record<string, unknown> = { ...(total.fromBook ?? wanted) }
            for (const key of keys) {
              if (wanted[key] === undefined) delete from[key]
              else from[key] = structuredClone(wanted[key])
            }
            return { ...next, fromBook: from as unknown as TakeoffTotalFromBook }
          }),
        }),
      })
    }
  }
  const kept = new Set(inBook.map((entry) => entry.id))
  for (const copy of state.totals)
    if (isLinkedTo(copy, book.bookId) && !kept.has(copy.templateLink!.templateId))
      found.push({
        change: {
          ...head('totalGone', copy.templateLink!.templateId, copy.name),
          what: 'No longer in the book: stays as this project’s own',
        },
        gated: false,
        write: (now) => ({
          ...now,
          totals: now.totals.map((total) => {
            if (total.id !== copy.id) return total
            const { templateLink: _link, fromBook: _from, ...rest } = total
            return rest
          }),
        }),
      })
  return found
}

/** "Walls › Columns", as a list shows a folder. */
function pathOf(folders: readonly PdfTakeoffFolder[], folder: PdfTakeoffFolder): string {
  const names = [folder.name]
  const seen = new Set([folder.id])
  let parent = folder.parentId
  while (parent && !seen.has(parent)) {
    seen.add(parent)
    const above = folders.find((entry) => entry.id === parent)
    if (!above) break
    names.unshift(above.name)
    parent = above.parentId
  }
  return names.join(' › ')
}

const familiesOf = (list: readonly TakeoffTemplateFamily[]): TakeoffTemplateFamily[] =>
  list.flatMap((entry) => [entry, ...familiesOf(entry.families)])

/**
 * A family's field defaults (F4, F5 level 6) where the book's differ from the copy's, under the key
 * of the family's own change (`src/takeoff/template-changes.ts`), so accepting one takes both. The
 * defaults of the project's own fields (no copy of this book's) are its own: left out of the
 * comparison and kept on accept.
 */
function familyDefaultsFound(picked: PickedTemplate, state: CopyState): Found[] {
  const { book } = picked
  if (book.revision === picked.accepted) return []
  const fields = fieldMapOf(state.fields, book.bookId)
  const bookOwn = new Set(
    state.fields.filter((field) => isLinkedTo(field, book.bookId)).map((field) => field.id),
  )
  const ofBook = (defaults: PdfFieldDefaults | undefined) =>
    Object.fromEntries(Object.entries(defaults ?? {}).filter(([id]) => bookOwn.has(id)))
  const found: Found[] = []
  for (const entry of book.template.groups.flatMap((group) => familiesOf(group.families))) {
    const folder = state.folders.find((held) => isLinkedTo(held, book.bookId, entry.id))
    if (!folder) continue
    const wanted = familyOf(entry, book, fields)?.fieldDefaults ?? {}
    if (same(ofBook(folder.family?.fieldDefaults), wanted)) continue
    const folderId = folder.id
    found.push({
      change: {
        key: `template:${book.bookId}:family:${entry.id}:${book.revision}`,
        bookId: book.bookId,
        bookName: book.bookName,
        bookRevision: book.revision,
        kind: 'family',
        templateId: entry.id,
        name: pathOf(state.folders, folder),
        what: 'Field defaults',
      },
      gated: true,
      write: (now) => ({
        ...now,
        folders: now.folders.map((held) => {
          if (held.id !== folderId) return held
          const own = Object.fromEntries(
            Object.entries(held.family?.fieldDefaults ?? {}).filter(([id]) => !bookOwn.has(id)),
          )
          const fieldDefaults = { ...own, ...structuredClone(wanted) }
          const { fieldDefaults: _old, ...rest } = held.family ?? {}
          const family: PdfConditionFamily = Object.keys(fieldDefaults).length
            ? { ...rest, fieldDefaults }
            : rest
          const { family: _family, ...folderRest } = held
          return Object.keys(family).length ? { ...folderRest, family } : folderRest
        }),
      }),
    })
  }
  return found
}

function compareInput(picked: PickedTemplate, state: CopyState) {
  const { book, accepted } = picked
  const fields = fieldMapOf(state.fields, book.bookId)
  return {
    book,
    accepted,
    folders: state.folders,
    familyCopy: (entry: TakeoffTemplateFamily) => asCopy(familyOf(entry, book, fields)),
  }
}

/**
 * Every change of one picked book, a family's setup and defaults made one row, with whether it
 * holds the revision back.
 */
function changesOf(
  picked: PickedTemplate,
  state: CopyState,
): { change: TemplateChange; gated: boolean }[] {
  const rows = new Map<string, { change: TemplateChange; gated: boolean }>()
  for (const change of templateChanges(compareInput(picked, state)))
    rows.set(change.key, { change, gated: change.kind === 'family' })
  for (const { change, gated } of familyDefaultsFound(picked, state)) {
    const held = rows.get(change.key)
    rows.set(
      change.key,
      held
        ? { gated: true, change: { ...held.change, what: `${held.change.what}, ${change.what}` } }
        : { change, gated },
    )
  }
  for (const { change, gated } of fieldFound(picked, state)) rows.set(change.key, { change, gated })
  for (const { change, gated } of totalFound(picked, state)) rows.set(change.key, { change, gated })
  return [...rows.values()]
}

const stateOf = (project: ProjectDocument): CopyState => {
  const setup = projectTakeoffOf(project)
  return {
    fields: setup.fields ?? [],
    folders: setup.conditions?.folders ?? [],
    conditions: setup.conditions?.conditions ?? [],
    totals: setup.totals ?? [],
  }
}

/** What differs in `project` from `picked`. Pure. */
export function projectTemplateChanges(
  project: ProjectDocument,
  picked: readonly PickedTemplate[],
): TemplateChange[] {
  const state = stateOf(project)
  return picked.flatMap((entry) => changesOf(entry, state).map(({ change }) => change))
}

/**
 * `project` with changes `keys` taken: its fields, its families, the conditions that inherit them,
 * and each book's revision once nothing gated of it is left to accept. The refusal, when a key no
 * longer stands or the result would not save. Pure.
 */
export function projectWithTemplateChanges(
  project: ProjectDocument,
  picked: readonly PickedTemplate[],
  keys: ReadonlySet<string>,
): ProjectDocument | string {
  const setup = projectTakeoffOf(project)
  let state = stateOf(project)
  const taken = new Set<string>()
  for (const entry of picked) {
    // Fields first: a family's defaults name them.
    for (const { change, write } of fieldFound(entry, state)) {
      if (!keys.has(change.key)) continue
      state = write(state)
      taken.add(change.key)
    }
    const made = withTemplateChanges(compareInput(entry, state), keys)
    state = { ...state, folders: made.folders }
    for (const key of made.taken) taken.add(key)
    for (const { change, write } of familyDefaultsFound(entry, state)) {
      if (!keys.has(change.key)) continue
      state = write(state)
      taken.add(change.key)
    }
    // Last: a total's badges name fields and families that came in above. New ones first, as a
    // formula's badge may name one.
    const totals = totalFound(entry, state).filter((found) => keys.has(found.change.key))
    for (const { change, write } of totals.filter(({ change }) => change.what === 'New total')) {
      state = write(state)
      taken.add(change.key)
    }
    for (const { change } of totals) {
      if (taken.has(change.key)) continue
      const again = totalFound(entry, state).find((found) => found.change.key === change.key)
      if (again) state = again.write(state)
      taken.add(change.key)
    }
  }
  if ([...keys].some((key) => !taken.has(key)))
    return 'The book changed since this was listed: list the changes again.'
  const records = {
    measurementTypes: setup.conditions?.conditions ?? [],
    takeoffFolders: setup.conditions?.folders ?? [],
  }
  const base = { records } as unknown as PdfDocument
  const candidate = {
    records: {
      measurementTypes: structuredClone(state.conditions),
      takeoffFolders: structuredClone(state.folders),
    },
  } as unknown as PdfDocument
  // A project's setup is no document: the funnel's step is taken here.
  applyConditionFamilies(base, candidate)
  for (const type of candidate.records.measurementTypes) applyDrawFrom(candidate.records, type)
  const after = new Map(
    picked.map((entry) => [entry.book.bookId, changesOf(entry, state).some((row) => row.gated)]),
  )
  const { fields, totals } = state
  const next = reviseProjectDocument(project, (draft) => {
    draft.takeoff = {
      ...draft.takeoff,
      ...(setup.conditions
        ? {
            conditions: {
              folders: candidate.records.takeoffFolders,
              conditions: candidate.records.measurementTypes,
            },
          }
        : {}),
      ...(fields.length ? { fields } : {}),
    }
    if (totals.length) draft.takeoff = { ...draft.takeoff, totals }
    else if (draft.takeoff) {
      delete draft.takeoff.totals
      if (!Object.keys(draft.takeoff).length) delete draft.takeoff
    }
    draft.takeoffTemplates = (draft.takeoffTemplates ?? []).map((pick) => {
      const book = picked.find((entry) => entry.book.bookId === pick.bookId)?.book
      return book && after.get(pick.bookId) === false ? { ...pick, revision: book.revision } : pick
    })
  })
  const before = new Set(projectTakeoffErrors(setup))
  const error = projectTakeoffErrors(projectTakeoffOf(next)).find((entry) => !before.has(entry))
  return error ? `This change cannot be accepted: ${error}` : next
}

/** The books `project` picked as read, and the names of those that could not be. */
async function readPicked(link: Link | null | undefined, project: ProjectDocument) {
  const named = await link?.books().catch(() => null)
  const picked: PickedTemplate[] = []
  const unread: string[] = []
  for (const { bookId, revision } of project.takeoffTemplates ?? []) {
    const book = await link?.takeoffBookTemplate?.(bookId).catch(() => null)
    const labels = named?.find((entry) => entry.documentId === bookId)
    if (book && labels) picked.push({ book, accepted: revision, labels })
    else unread.push(labels?.name ?? book?.bookName ?? bookId)
  }
  return { picked, unread }
}

const rowsOf = (
  bids: readonly EstimateTemplateEffects[],
  key: string,
): TakeoffTemplateBidEffect[] =>
  bids.map((bid) => {
    const effect = bid.effects[key]
    return {
      bidId: bid.bidId,
      delta: effect?.delta ?? null,
      changes: effect?.changes ?? 0,
      held: effect?.held ?? 0,
    }
  })

/** Each change's and all the changes' effects on the project's bids; empty when not to be read. */
async function effectsOf(
  run: TemplateChangesRun,
  link: Link | null | undefined,
  project: ProjectDocument,
  picked: readonly PickedTemplate[],
  changes: readonly TemplateChange[],
): Promise<EstimateTemplateEffects[]> {
  const read = link?.takeoffTemplateEffects
  if (!run.whatIf || !read || !changes.length) return []
  const proposed: { key: string; keys: string[] }[] = [
    { key: ALL, keys: changes.map((change) => change.key) },
    ...changes
      .slice(0, TEMPLATE_EFFECT_LIMIT)
      .map((change) => ({ key: change.key, keys: [change.key] })),
  ]
  const base = run.whatIf(project)
  const variants = proposed.flatMap(({ key, keys }) => {
    const next = projectWithTemplateChanges(project, picked, new Set(keys))
    return typeof next === 'string' ? [] : [{ key, ...run.whatIf!(next) }]
  })
  try {
    return await read.call(link, {
      projectId: project.documentId,
      base: base.port,
      variants: variants.map(({ key, port }) => ({ key, port })),
    })
  } catch {
    return []
  } finally {
    base.dispose()
    for (const variant of variants) variant.dispose()
  }
}

/**
 * What differs and what each would do to each bid; changes nothing. `only` leaves out the rest, of
 * the effects too.
 */
export async function listTemplateChanges(
  run: TemplateChangesRun,
  projectId: string,
  only: (change: TemplateChange) => boolean = () => true,
): Promise<TakeoffTemplateChangeList> {
  const project = await run.editor.read(projectId)
  const link = await run.link()
  const { picked, unread } = await readPicked(link, project)
  const changes = projectTemplateChanges(project, picked).filter(only)
  const bids = await effectsOf(run, link, project, picked, changes)
  return {
    changes: changes.map(
      (change): TakeoffTemplateChangeRow => ({ ...change, effects: rowsOf(bids, change.key) }),
    ),
    bids: bids.map(({ bidId, name, state, currency, readsPdf }) => ({
      id: bidId,
      name,
      state,
      currency,
      readsPdf,
    })),
    total: rowsOf(bids, ALL),
    unread,
  }
}

/** Reads a closed Live bid now; one open anywhere reads it itself. Never refuses. */
async function reachBids(run: TemplateChangesRun, projectId: string) {
  const link = await run.link()
  const reached = await link?.autoBind(projectId, 'project', { make: false }).catch(() => null)
  return reached?.copies ?? []
}

/** What each project's last accept took, and the changes a person undid: not followed again. */
interface Taken {
  last: Map<string, readonly string[]>
  undone: Set<string>
}
const takenOfRuns = new WeakMap<TemplateChangesRun, Taken>()
function takenOf(run: TemplateChangesRun): Taken {
  const held = takenOfRuns.get(run) ?? { last: new Map(), undone: new Set() }
  takenOfRuns.set(run, held)
  return held
}
const undoneKey = (projectId: string, key: string) => `${projectId}\u0000${key}`

/** Takes `keys` (absent: every change listed) as one step; the refusal, or what it took. */
export async function acceptTemplateChanges(
  run: TemplateChangesRun,
  projectId: string,
  keys?: readonly string[],
): Promise<{ accepted: string[]; copies?: readonly EstimateBookCopies[] } | { refusal: string }> {
  let accepted: string[] = []
  const link = await run.link()
  const taken = takenOf(run)
  taken.last.delete(projectId)
  const outcome = await run.editor.edit(projectId, ACCEPT_LABEL, async (project) => {
    const { picked, unread } = await readPicked(link, project)
    if (unread.length) return `${unread[0]} could not be read, so nothing was accepted.`
    const listed = projectTemplateChanges(project, picked).map((change) => change.key)
    accepted = [...(keys ?? listed)]
    if (!accepted.length) return project
    return projectWithTemplateChanges(project, picked, new Set(accepted))
  })
  if (!outcome.ok) return { refusal: outcome.reason }
  if (!outcome.changed) return { accepted: [] }
  taken.last.set(projectId, accepted)
  const copies = await reachBids(run, projectId)
  return { accepted, ...(copies.length ? { copies } : {}) }
}

/**
 * workbook-to-estimate.md WE44: the book fields an edit made from this project's own takeoff sheet
 * touched (a work item added, or its formula, unit, name, Priced by, Split lines by, Cost under
 * changed, or it gone), which the project takes with the families' changes.
 */
export interface TemplateFollowFields {
  bookId: string
  /** The book's field ids (`TakeoffTemplateField.id`), as the edit touched them. */
  fieldIds: readonly string[]
}

/** Whether `change` is a change to one of the fields `also` names (WE44). */
const touchedBy = (change: TemplateChange, also: TemplateFollowFields | undefined) =>
  !!also &&
  change.kind === 'field' &&
  change.bookId === also.bookId &&
  also.fieldIds.includes(change.templateId)

/**
 * The project follows its books (WB73): every family change listed taken as one step, with what
 * moved and each bid's $ effect, read before it, and what the bids did with their own copies.
 * Nothing listed, the project is not written, and the bids are still asked. A refusal leaves the
 * changes listed, for a person to accept.
 *
 * WE44 (changing F15 for this one case): `also`, the fields an edit from this project's own takeoff
 * sheet touched, are taken in the same step, so the same undo step undoes both. Every other field
 * change stays offered, and other projects on the book are offered this one, as before.
 */
export async function followBook(
  run: TemplateChangesRun,
  projectId: string,
  also?: TemplateFollowFields,
): Promise<TakeoffBookFollow> {
  const list = await listTemplateChanges(
    run,
    projectId,
    (change) =>
      (change.kind === 'family' || touchedBy(change, also)) &&
      !takenOf(run).undone.has(undoneKey(projectId, change.key)),
  )
  if (!list.changes.length) {
    const copies = await reachBids(run, projectId)
    return { moved: [], bids: [], ...(copies.length ? { copies } : {}) }
  }
  const outcome = await acceptTemplateChanges(
    run,
    projectId,
    list.changes.map((change) => change.key),
  )
  if ('refusal' in outcome) return { moved: [], bids: [], refusal: outcome.refusal }
  return {
    moved: list.changes.map(({ name, what }) => ({ name, what })),
    bids: list.bids.map((bid) => {
      const effect = list.total.find((row) => row.bidId === bid.id)
      return {
        ...bid,
        delta: effect?.delta ?? null,
        changes: effect?.changes ?? 0,
        held: effect?.held ?? 0,
      }
    }),
    ...(outcome.copies ? { copies: outcome.copies } : {}),
  }
}

/** Undoes the accept, if it is still the project's last step; the refusal, or null. */
export async function undoTemplateChanges(
  run: TemplateChangesRun,
  projectId: string,
): Promise<string | null> {
  const next = run.editor.nextStep(projectId)
  if (next !== ACCEPT_LABEL)
    return next ? `A later step comes first: ${next}.` : 'Nothing to undo on this project.'
  const outcome = await run.editor.undo(projectId)
  if (!outcome.ok) return outcome.reason
  const taken = takenOf(run)
  for (const key of taken.last.get(projectId) ?? []) taken.undone.add(undoneKey(projectId, key))
  await reachBids(run, projectId)
  return null
}

/** Whether the project's last step here is an accept. */
export const templateChangesUndoable = (run: TemplateChangesRun, projectId: string): boolean =>
  run.editor.nextStep(projectId) === ACCEPT_LABEL
