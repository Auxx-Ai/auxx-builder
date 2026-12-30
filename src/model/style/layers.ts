/**
 * Layers of a style (system → category or subcategory or type → view → element). Pure: a layer is
 * any subset of a style's fields, and a field takes its value from the topmost layer that sets it.
 */

/** One layer of a style: any subset of the fields, or nothing. */
export type StyleLayer<T> = Partial<T> | undefined

/** Resolved values with, per field, the layer each came from. */
export interface Layered<T, S extends string> {
  readonly values: T
  readonly sources: { readonly [K in keyof T]: S }
}

/**
 * Reads each key of `base` from the first of `layers` that sets it (a value other than undefined),
 * else from `base` itself, whose source is `baseSource`. `layers` is topmost first.
 */
export function layered<T extends object, S extends string>(
  base: T,
  baseSource: S,
  layers: readonly (readonly [S, StyleLayer<T>])[],
): Layered<T, S> {
  const values = { ...base }
  const sources = {} as { [K in keyof T]: S }
  for (const key of Object.keys(base) as (keyof T)[]) {
    sources[key] = baseSource
    for (const [source, layerValues] of layers) {
      const value = layerValues?.[key]
      if (value === undefined) continue
      values[key] = value as T[keyof T]
      sources[key] = source
      break
    }
  }
  return { values, sources }
}
