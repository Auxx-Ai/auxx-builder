/**
 * A Visual Search's options: the defaults the section, the agent tools and saved searches start
 * from, and the Elevations switch. The values are `PDF_VISUAL_SEARCH.job`'s
 * (`config/pdf-policy.ts`).
 */
import { PDF_VISUAL_SEARCH } from '../../config/pdf-policy'
import type { ViewKind } from '../drawing-index/passes'
import type { VisualSearchOptions } from './model'

const { defaultViewKinds, elevationKind } = PDF_VISUAL_SEARCH.job

/** Counted view kinds with the Elevations switch off and on. */
export const VISUAL_SEARCH_DEFAULT_VIEW_KINDS: readonly ViewKind[] = defaultViewKinds
export const VISUAL_SEARCH_ELEVATION_VIEW_KINDS: readonly ViewKind[] = Object.freeze([
  ...defaultViewKinds,
  elevationKind,
])

/** A search's options when none are given: the set, any rotation and mirror, plans and RCPs. */
export const defaultVisualSearchOptions = (): VisualSearchOptions => ({
  anySize: false,
  sameRotation: false,
  scope: { kind: 'set' },
  countedViewKinds: [...VISUAL_SEARCH_DEFAULT_VIEW_KINDS],
})

/** Whether elevations are counted (SSR-D7's Elevations switch). */
export const elevationsCounted = (options: VisualSearchOptions) =>
  options.countedViewKinds.includes(elevationKind)

/** The options with the Elevations switch on or off. */
export function withElevations(options: VisualSearchOptions, on: boolean): VisualSearchOptions {
  const kinds = options.countedViewKinds.filter((kind: ViewKind) => kind !== elevationKind)
  return { ...options, countedViewKinds: on ? [...kinds, elevationKind] : kinds }
}
