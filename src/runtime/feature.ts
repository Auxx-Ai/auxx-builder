/**
 * Runtime features (wave 2): one module per editor feature, holding its state (store cells),
 * derived values and commands outside React. Created once per runtime.
 *
 * Contract:
 * - `create` runs once per runtime. It makes the feature's cells (named `<feature>.<value>` for the
 *   event log), its derived values and its commands, and registers its cancels, activities, commit
 *   guards and handler gates. It returns the feature's API.
 * - `deps()` returns the editor values the feature reads but does not own. Call it when a value is
 *   needed (at command time), never at creation: it always returns the latest render's values.
 * - `dispose` (optional) undoes subscriptions and registrations; it runs when the editor unmounts.
 */
import type { EditorRuntime, EditorRuntimeTypes } from './core/runtime'

export interface FeatureContext<Deps, T extends EditorRuntimeTypes = EditorRuntimeTypes> {
  readonly runtime: EditorRuntime<T>
  /** The latest render's values of what the feature reads but does not own. */
  readonly deps: () => Deps
}

export interface FeatureInstance {
  dispose?(): void
}

export interface FeatureDefinition<
  Deps,
  Api extends FeatureInstance,
  T extends EditorRuntimeTypes = EditorRuntimeTypes,
> {
  readonly name: string
  readonly create: (context: FeatureContext<Deps, T>) => Api
}

export function defineFeature<
  Deps,
  Api extends FeatureInstance,
  T extends EditorRuntimeTypes = EditorRuntimeTypes,
>(
  name: string,
  create: (context: FeatureContext<Deps, T>) => Api,
): FeatureDefinition<Deps, Api, T> {
  return { name, create }
}
