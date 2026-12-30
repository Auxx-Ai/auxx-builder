/**
 * The Estimator's framing member record kind: `joist`, every joist, rafter and stud, or
 * `joist?role=<role>`, the members of one role (ridges, hips, sub-fascias…). Free text like the
 * Parts and rebar kinds (`part-record-kind.ts`), so a binding narrowed to a role needs no estimate
 * schema step. Pure, importing only config: the design side (`agent/design/quantity-source.ts`) and
 * the Estimator both read it.
 */
import { FRAMING_ROLE_LABELS, type FramingRoleKey } from '../../config/framing-roles'

/** The base record kind of framing members. */
export const FRAMING_RECORD_KIND = 'joist'

/** What a framing record kind narrows to; absent = every role. */
export interface FramingKindFilter {
  role?: FramingRoleKey
}

/** The framing roles, in list order. */
export const FRAMING_ROLE_KEYS = Object.keys(FRAMING_ROLE_LABELS) as readonly FramingRoleKey[]

/** A role's name in a list of roles, where a wall's header is told from a floor's. */
export const framingRoleChoiceLabel = (role: FramingRoleKey): string =>
  role === 'header-wall' ? 'Wall header' : FRAMING_ROLE_LABELS[role]

/** The framing record kind of `filter` (`joist` when it narrows nothing). */
export const framingRecordKind = (filter: FramingKindFilter = {}): string =>
  filter.role ? `${FRAMING_RECORD_KIND}?role=${filter.role}` : FRAMING_RECORD_KIND

/** The filter of framing record kind `kind`, or undefined when `kind` is no framing kind. */
export function parseFramingRecordKind(kind: string): FramingKindFilter | undefined {
  if (kind === FRAMING_RECORD_KIND) return {}
  const role = FRAMING_ROLE_KEYS.find((key) => kind === framingRecordKind({ role: key }))
  return role && { role }
}

/** The role `text` names, by its key or its name ("hip", "Hip rafter"). */
export function framingRoleOf(text: string): FramingRoleKey | undefined {
  const asked = text.trim().toLowerCase()
  return (
    FRAMING_ROLE_KEYS.find((key) => key === asked) ??
    FRAMING_ROLE_KEYS.find((key) => framingRoleChoiceLabel(key).toLowerCase() === asked)
  )
}
