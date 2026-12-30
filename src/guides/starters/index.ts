/**
 * The Auxx starter guides ("Layers" 1): shipped data, one per discipline for now. Concrete only, as
 * a skeleton; its text comes in `TG-6`. Other disciplines get a starter once someone with that
 * trade's practice writes it.
 */
import { CONCRETE_STARTER } from './concrete'
import type { StarterGuide } from './types'

export type { StarterGuide } from './types'
export { CONCRETE_STARTER } from './concrete'

/** Every starter, in the New guide dialog's order. */
export const STARTER_GUIDES: readonly StarterGuide[] = Object.freeze([CONCRETE_STARTER])

/** The starter of `id`, or undefined (a starter a later release removed). */
export const starterGuide = (id: string): StarterGuide | undefined =>
  STARTER_GUIDES.find((starter) => starter.id === id)

/** The starters of `discipline`. */
export const startersFor = (discipline: string): StarterGuide[] =>
  STARTER_GUIDES.filter((starter) => starter.discipline === discipline)
