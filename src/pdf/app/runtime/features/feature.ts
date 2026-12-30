/**
 * `defineFeature` for the PDF app: the editor's contract (`src/app/editor-runtime/features/
 * feature.ts`), with `runtime` typed as the whole `PdfAppRuntime` (its `tabs` and `refs` too). The
 * definition is the editor's, so `useRuntimeFeature(runtime, definition, deps)` creates it.
 */
import {
  defineFeature,
  type FeatureDefinition,
  type FeatureInstance,
} from '../../../../runtime/feature'
import type { PdfAppRuntime, PdfAppRuntimeTypes } from '../core'

export interface PdfAppFeatureContext<Deps> {
  readonly runtime: PdfAppRuntime
  /** The latest render's values of what the feature reads but does not own. */
  readonly deps: () => Deps
}

export function definePdfAppFeature<Deps, Api extends FeatureInstance>(
  name: string,
  create: (context: PdfAppFeatureContext<Deps>) => Api,
): FeatureDefinition<Deps, Api, PdfAppRuntimeTypes> {
  // `useRuntimeFeature` is given the PDF app runtime, so the core runtime it passes is that one.
  return defineFeature<Deps, Api, PdfAppRuntimeTypes>(name, ({ runtime, deps }) =>
    create({ runtime: runtime as PdfAppRuntime, deps }),
  )
}
