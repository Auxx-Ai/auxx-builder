/**
 * The one pattern resolver: where the scene, print, PDF and PNG export, vector views and DXF turn a
 * saved `patternId` (a `LinePatternRef` or `FillPatternRef`) into what they draw. A system record
 * resolves in code (`model/system-patterns.ts`); a design record through the design's library,
 * threaded from where the design is at hand (`lazyPatternLibrary(d)`), never read from a global.
 * `'none'`, an absent ref and a ref that resolves nowhere draw nothing (a line: solid). Pure: no
 * React, no three.
 *
 * Line patterns are paper lengths at every pen (PT8): only a dot's drawn length follows the pen.
 * Fill patterns: a drafting record is paper mm (× the view's scale where drawn in model space); a
 * model record is model mm at every scale and starts at its element (`modelPatternFrame`), never
 * at the camera.
 */
import {
  systemFillPattern,
  systemFillPatternBuiltIn,
  systemLinePattern,
} from '../model/system-patterns'
import { fillPatternParams, type RegionPatternParams } from '../model/fill-patterns'
import type { ModelPatternFrame } from '../model/pattern-alignment'
import type { FillPatternRef, LinePatternRef } from '../model/pattern-refs'
import {
  fillPatternRecordParams,
  linePatternDashMm,
  type FillPatternDefinition,
  type FillPatternFamily,
  type LinePatternDefinition,
  type PatternLibrary,
} from '../model/patterns'
import type { OverlayDash } from './primitives/overlay-line'
import { CSS_PX_PER_PAPER_MM } from '../units/paper'

export type { PatternLibrary }

const NO_COLLECTION = {}
const libraries = new WeakMap<object, WeakMap<object, PatternLibrary>>()

/** `collection[id]` when own (never a prototype key). */
const ownRecord = <T>(collection: Readonly<Record<string, T>> | undefined, id: string) =>
  collection && Object.hasOwn(collection, id) ? collection[id] : undefined

/**
 * `d`'s design pattern records, looked up by id. The same object while `d`'s two pattern
 * collections are the same objects, so memos and shader programs keyed by it survive edits that
 * change no pattern record.
 */
export function lazyPatternLibrary(d: {
  readonly records?: {
    readonly linePatterns?: Readonly<Record<string, LinePatternDefinition>>
    readonly fillPatterns?: Readonly<Record<string, FillPatternDefinition>>
  }
}): PatternLibrary {
  const lines = d.records?.linePatterns
  const fills = d.records?.fillPatterns
  const lineKey = lines ?? NO_COLLECTION
  const fillKey = fills ?? NO_COLLECTION
  let byFill = libraries.get(lineKey)
  if (!byFill) libraries.set(lineKey, (byFill = new WeakMap()))
  let library = byFill.get(fillKey)
  if (!library) {
    library = {
      line: (id) => (id ? ownRecord(lines, id) : undefined),
      fill: (id) => (id ? ownRecord(fills, id) : undefined),
    }
    byFill.set(fillKey, library)
  }
  return library
}

/** The line pattern record `id` names: a system record, else the library's; undefined when unresolved. */
export function linePatternRecord(
  patterns: PatternLibrary | undefined,
  id: LinePatternRef | string | undefined,
): LinePatternDefinition | undefined {
  if (!id) return undefined
  return systemLinePattern(id) ?? patterns?.line(id)
}

/** The fill pattern record `ref` names; undefined for `'none'`, absent or unresolved. */
export function fillPatternRecord(
  patterns: PatternLibrary | undefined,
  ref: FillPatternRef | string | null | undefined,
): FillPatternDefinition | undefined {
  if (!ref || ref === 'none') return undefined
  return systemFillPattern(ref) ?? patterns?.fill(ref)
}

/**
 * The paper-mm dashes (alternating on and off) of line pattern `id` at pen `penMm`, or null for a
 * line that draws solid: Solid, an absent id or one that resolves nowhere. The lengths are the
 * record's at every pen (PT8).
 */
export function lineDashMm(
  patterns: PatternLibrary | undefined,
  id: LinePatternRef | string | undefined,
  penMm: number,
): number[] | null {
  const record = linePatternRecord(patterns, id)
  return record ? linePatternDashMm(record, penMm) : null
}

/**
 * Paper-mm dashes as an `OverlayDash` in CSS pixels (× `paperLineScale` off screen). Every segment
 * is kept (PT9: the line material draws any even count of dash and gap lengths); an odd list
 * repeats once so its on and off lengths alternate.
 */
export function screenDashFromMm(
  dashMm: readonly number[] | null | undefined,
  paperLineScale = 1,
): OverlayDash | null {
  if (!dashMm?.length) return null
  let values = dashMm.map((mm) => Math.max(0, mm) * CSS_PX_PER_PAPER_MM * paperLineScale)
  if (values.every((v) => v === 0)) return null
  if (values.length % 2) values = [...values, ...values]
  return { space: 'screen', pattern: values }
}

/** The screen dashes of line pattern `id` at pen `penMm` (`lineDashMm`, `screenDashFromMm`). */
export const lineScreenDash = (
  patterns: PatternLibrary | undefined,
  id: LinePatternRef | string | undefined,
  penMm: number,
  paperLineScale = 1,
): OverlayDash | null => screenDashFromMm(lineDashMm(patterns, id, penMm), paperLineScale)

/**
 * A drawing description with where its lengths live: `model` marks a model pattern's families,
 * already in model mm (drawn at every scale as they are); without it the lengths are paper mm.
 */
export type DrawnPatternParams = RegionPatternParams & { readonly model?: true }

/** Whether `params` is a model pattern (model mm at every scale). */
export const isModelPattern = (params: RegionPatternParams): boolean =>
  (params as DrawnPatternParams).model === true

/** What a fill lookup needs beyond the ref. */
export interface FillPatternContext {
  /** The design's records (`lazyPatternLibrary`); system records resolve without it. */
  patterns?: PatternLibrary
  /**
   * Where a model pattern starts (PT13: its element plus the face's saved alignment, plan model
   * mm); absent: the design origin. Drafting patterns ignore it (they keep the paper frame).
   */
  frame?: ModelPatternFrame
}

/** `family` turned by `angleRad` about the origin, then moved by `origin`. */
function framedFamily(family: FillPatternFamily, frame: ModelPatternFrame): FillPatternFamily {
  const c = Math.cos(frame.angleRad),
    s = Math.sin(frame.angleRad)
  return {
    angleRad: family.angleRad + frame.angleRad,
    originMm: {
      x: frame.originMm.x + c * family.originMm.x - s * family.originMm.y,
      y: frame.originMm.y + s * family.originMm.x + c * family.originMm.y,
    },
    offsetMm: family.offsetMm,
    shiftMm: family.shiftMm,
    dashesMm: [...family.dashesMm],
  }
}

/**
 * What fill pattern `ref` draws: `none` for `'none'`, an absent ref or one that resolves nowhere;
 * `solid` for a solid record. A system record draws through the built-in description it was made
 * from (exactly its look, on the GPU's line, dot and motif paths); a design drafting record its
 * families in paper mm; a design model record its families in model mm (`model: true`), started at
 * `context.frame`.
 */
export function fillPatternDrawParams(
  ref: FillPatternRef | string | null | undefined,
  context: FillPatternContext = {},
): DrawnPatternParams {
  if (!ref || ref === 'none') return { kind: 'none' }
  const builtIn = systemFillPatternBuiltIn(ref)
  if (builtIn) return fillPatternParams(builtIn.pattern, builtIn.spacingMm, builtIn.angleDeg)
  const record = fillPatternRecord(context.patterns, ref)
  if (!record) return { kind: 'none' }
  const params = fillPatternRecordParams(record, { viewScale: 1 })
  if (record.target !== 'model' || params.kind !== 'families') return params
  const frame = context.frame
  return {
    kind: 'families',
    families: frame ? params.families.map((f) => framedFamily(f, frame)) : params.families,
    model: true,
  }
}

/** A family with every length × `k` (origin, spacing, shift, dashes); its angle kept. */
export const scaledFamily = (family: FillPatternFamily, k: number): FillPatternFamily => ({
  angleRad: family.angleRad,
  originMm: { x: family.originMm.x * k, y: family.originMm.y * k },
  offsetMm: family.offsetMm * k,
  shiftMm: family.shiftMm * k,
  dashesMm: family.dashesMm.map((d) => d * k),
})

/**
 * `params` in model mm: a drafting pattern's lengths × `k` (the view's scale, model mm per paper
 * mm); a model pattern unchanged (already model mm).
 */
export function scaledPatternParams(params: RegionPatternParams, k: number): RegionPatternParams {
  if (isModelPattern(params)) return params
  switch (params.kind) {
    case 'lines':
    case 'dots':
    case 'motif':
      return { ...params, spacingMm: params.spacingMm * k }
    case 'families':
      return { kind: 'families', families: params.families.map((f) => scaledFamily(f, k)) }
    default:
      return params
  }
}

/**
 * `params` in paper mm on a sheet or symbol drawn at `viewScale` (model mm per paper mm): a model
 * pattern's lengths ÷ the scale; a drafting pattern unchanged.
 */
export function paperPatternParams(
  params: RegionPatternParams,
  viewScale: number,
): RegionPatternParams {
  if (!isModelPattern(params) || params.kind !== 'families') return params
  const k = viewScale > 0 ? 1 / viewScale : 1
  return { kind: 'families', families: params.families.map((f) => scaledFamily(f, k)) }
}

/**
 * The spacing that decides a pattern's density (tint when too dense, dot sizes): `spacingMm`, or
 * a record's closest family spacing; 0 for none and solid.
 */
export function patternSpacingMm(params: RegionPatternParams): number {
  if ('spacingMm' in params) return params.spacingMm
  if (params.kind !== 'families') return 0
  const offsets = params.families.map((f) => Math.abs(f.offsetMm)).filter((o) => o > 0)
  return offsets.length ? Math.min(...offsets) : 0
}

/**
 * A memo or shader program key of fill pattern `ref` as drawn: the ref of a system pattern (fixed
 * in code), the record's content of a design pattern (an edited record draws anew).
 */
export function fillPatternKey(
  patterns: PatternLibrary | undefined,
  ref: FillPatternRef | string | null | undefined,
): string {
  if (!ref || ref === 'none' || systemFillPattern(ref)) return ref ?? ''
  const record = patterns?.fill(ref)
  return record ? JSON.stringify([ref, record.target, record.solid ?? false, record.families]) : ref
}
