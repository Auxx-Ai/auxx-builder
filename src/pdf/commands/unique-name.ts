/**
 * The unique-name check of the named records commands add and rename (markup statuses and layers,
 * markup and measurement types, conditions, takeoff families and views): a name is trimmed, and
 * refused when blank or when another item in its scope has it regardless of case.
 */
import { refuse } from './markups'

/** What a unique-name check refuses with. */
interface UniqueNameMessages {
  /** The refusal of a blank name. */
  blank: string
  /** The refusal of a taken name, given the trimmed name. */
  taken: (name: string) => string
}

/**
 * `name` trimmed when no item of `scope` but `exceptId` has it (trimmed, regardless of case);
 * refuses a blank or taken name with `messages`.
 */
export function uniqueName(
  scope: readonly { id: string; name: string }[],
  name: string,
  messages: UniqueNameMessages,
  exceptId?: string,
): string {
  const trimmed = name.trim()
  if (!trimmed) refuse(messages.blank)
  const lower = trimmed.toLowerCase()
  if (scope.some((item) => item.id !== exceptId && item.name.trim().toLowerCase() === lower))
    refuse(messages.taken(trimmed))
  return trimmed
}

/**
 * A trimmed name no other entry of `list` (but `exceptId`) has; refuses a blank name ("A `noun`
 * needs a name.") or a taken one ("There is already a `noun` named …").
 */
export const uniqueListName = (
  list: readonly { id: string; name: string }[],
  name: string,
  noun: string,
  exceptId?: string,
): string =>
  uniqueName(
    list,
    name,
    {
      blank: `A ${noun} needs a name.`,
      taken: (trimmed) => `There is already a ${noun} named "${trimmed}".`,
    },
    exceptId,
  )
