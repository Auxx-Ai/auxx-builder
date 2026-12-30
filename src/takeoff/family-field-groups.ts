/**
 * A family's fields in groups: the Inspector's Fields section for the book's fields, which have no
 * objects and no measures. Choices, Sizes, Numbers and Extras by kind and the default followed, as
 * `conditionFieldGroupOf`, Viewing by fixed id, then Calculated for a formula that reaches the
 * field. A short list stays flat, Viewing's fields counted out, beside Viewing's own group.
 */
import { isViewingField } from '../project-records/fixed-fields'
import type { TakeoffFieldDefault, TakeoffTemplateField } from './contract/fields'

/** At most this many fields: flat, since groups would only add headers (`FIELD_ROWS_FLAT_AT_MOST`). */
const FLAT_AT_MOST = 6

export type FamilyFieldGroupId =
  | 'flat'
  | 'choices'
  | 'sizes'
  | 'numbers'
  | 'extras'
  | 'viewing'
  | 'calculated'

export interface FamilyFieldGroup {
  id: FamilyFieldGroupId
  title: string
  fields: TakeoffTemplateField[]
  defaultOpen: boolean
  /** Opens a group that starts closed: this family sets one of its fields. */
  reveal: boolean
}

const GROUPS: readonly { id: FamilyFieldGroupId; title: string; defaultOpen: boolean }[] = [
  { id: 'choices', title: 'Choices', defaultOpen: true },
  { id: 'sizes', title: 'Sizes', defaultOpen: true },
  { id: 'numbers', title: 'Numbers', defaultOpen: true },
  { id: 'extras', title: 'Extras', defaultOpen: false },
  { id: 'viewing', title: 'Viewing', defaultOpen: false },
  { id: 'calculated', title: 'Calculated', defaultOpen: false },
]

interface FamilyFieldValue {
  /** Set on this family. */
  held: TakeoffFieldDefault | undefined
  /** What it reads with none set here. */
  followed: TakeoffFieldDefault | undefined
}

function groupOf(field: TakeoffTemplateField, value: FamilyFieldValue): FamilyFieldGroupId {
  // TP7: first, so an Offset with a formula stays in Viewing.
  if (isViewingField(field)) return 'viewing'
  // HF8: a hole's default stays in view, as a family changes it here.
  if (field.appliesTo !== 'holes' && (value.held ?? value.followed)?.kind === 'formula')
    return 'calculated'
  if (field.kind === 'choice' || field.kind === 'boolean') return 'choices'
  if (field.kind === 'length' || field.quantity === 'length') return 'sizes'
  return value.followed?.kind === 'constant' && value.followed.value === 0 ? 'extras' : 'numbers'
}

/**
 * The groups with fields, in order; null: draw the list flat. A short list holding Viewing's fields is
 * a `flat` group, drawn with no heading, then Viewing.
 */
export function familyFieldGroups(
  fields: readonly TakeoffTemplateField[],
  valueOf: (field: TakeoffTemplateField) => FamilyFieldValue,
): FamilyFieldGroup[] | null {
  const others = fields.filter((field) => !isViewingField(field))
  if (others.length <= FLAT_AT_MOST) {
    const viewing = fields.filter(isViewingField)
    if (!viewing.length) return null
    const group = GROUPS.find(({ id }) => id === 'viewing')!
    return [
      ...(others.length
        ? [{ id: 'flat' as const, title: '', defaultOpen: true, reveal: false, fields: others }]
        : []),
      {
        ...group,
        fields: viewing,
        reveal: viewing.some((field) => !!valueOf(field).held),
      },
    ]
  }
  const byGroup = new Map<FamilyFieldGroupId, TakeoffTemplateField[]>()
  const held = new Set<FamilyFieldGroupId>()
  for (const field of fields) {
    const value = valueOf(field)
    const id = groupOf(field, value)
    if (value.held) held.add(id)
    const list = byGroup.get(id)
    if (list) list.push(field)
    else byGroup.set(id, [field])
  }
  return GROUPS.flatMap((group) => {
    const list = byGroup.get(group.id)
    return list
      ? [{ ...group, fields: list, reveal: !group.defaultOpen && held.has(group.id) }]
      : []
  })
}
