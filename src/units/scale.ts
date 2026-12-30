/**
 * View scales. A scale is saved as one number: model millimetres per paper millimetre (`1/4" =
 * 1'-0"` → 48, `1:50` → 50). Names are display only.
 */
import type { UnitFamily } from './length'

/** The family of a design's units (`unitFamily`): scales follow it, not the unit itself. */
export type DisplayUnits = UnitFamily

export interface ScalePreset {
  id: string
  /** Model mm per paper mm. */
  ratio: number
  label: string
}

const architectural = (inches: string, ratio: number): ScalePreset => ({
  id: `arch-${ratio}`,
  ratio,
  label: `${inches}″ = 1′-0″`,
})
const engineering = (feet: number): ScalePreset => ({
  id: `eng-${feet}`,
  ratio: feet * 12,
  label: `1″ = ${feet}′`,
})
const metric = (n: number): ScalePreset => ({ id: `metric-${n}`, ratio: n, label: `1:${n}` })

/**
 * The listed scales by group, largest model size per paper size last within each group. Ids are
 * saved (views, PDF calibrations): never rename one. `12″ = 1′-0″` and `1:1`, `6″ = 1′-0″` and
 * `1:2` share a ratio; lists keyed by ratio take `distinctScalePresetsFor`.
 */
export const SCALE_PRESETS = {
  architectural: [
    architectural('12', 1),
    architectural('6', 2),
    architectural('3', 4),
    architectural('1-1/2', 8),
    architectural('1', 12),
    architectural('3/4', 16),
    architectural('1/2', 24),
    architectural('3/8', 32),
    architectural('1/4', 48),
    architectural('3/16', 64),
    architectural('1/8', 96),
    architectural('3/32', 128),
    architectural('1/16', 192),
    architectural('1/32', 384),
  ],
  engineering: [10, 20, 30, 40, 50, 60, 100, 200].map(engineering),
  metric: [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 1250, 2500].map(metric),
} as const satisfies Record<string, readonly ScalePreset[]>

export type ScalePresetGroup = keyof typeof SCALE_PRESETS

/** Default scale of new model views: 1/4″ = 1′-0″ in imperial designs, 1:50 in metric ones. */
export const DEFAULT_SCALE = { imperial: 48, metric: 50 } as const satisfies Record<
  DisplayUnits,
  number
>

const SAME = 1e-9

/** Preset groups searched first for `units` (imperial: architectural, engineering; metric: metric). */
function groupsFor(units: DisplayUnits): ScalePresetGroup[] {
  return units === 'metric'
    ? ['metric', 'architectural', 'engineering']
    : ['architectural', 'engineering', 'metric']
}

/** Every listed scale in one list, the groups of `units` first: what a scale list offers. */
export function scalePresetsFor(units: DisplayUnits): ScalePreset[] {
  return groupsFor(units).flatMap((group) => [...SCALE_PRESETS[group]])
}

/**
 * `scalePresetsFor(units)` with one preset per ratio, the first group's kept (`12″ = 1′-0″` in
 * imperial designs, `1:1` in metric ones): what a list whose values are ratios offers.
 */
export function distinctScalePresetsFor(units: DisplayUnits): ScalePreset[] {
  const seen = new Set<number>()
  return scalePresetsFor(units).filter((preset) => {
    if (seen.has(preset.ratio)) return false
    seen.add(preset.ratio)
    return true
  })
}

/**
 * The preset groups of `units` in list order (its own groups first), each without the ratios an
 * earlier group already lists: a grouped list whose values are ratios.
 */
export function distinctScalePresetGroupsFor(
  units: DisplayUnits,
): { group: ScalePresetGroup; presets: ScalePreset[] }[] {
  const kept = new Set(distinctScalePresetsFor(units))
  return groupsFor(units).map((group) => ({
    group,
    presets: SCALE_PRESETS[group].filter((preset) => kept.has(preset)),
  }))
}

/** The preset with this ratio, preferring the groups of `units`; undefined for a custom ratio. */
export function scalePreset(ratio: number, units: DisplayUnits): ScalePreset | undefined {
  for (const group of groupsFor(units)) {
    const preset = SCALE_PRESETS[group].find((p) => Math.abs(p.ratio - ratio) <= SAME)
    if (preset) return preset
  }
  return undefined
}

/** Display label of a scale: the preset's label, else `1:<ratio>` (up to three decimals). */
export function scaleLabel(ratio: number, units: DisplayUnits): string {
  const preset = scalePreset(ratio, units)
  if (preset) return preset.label
  return `1:${Number(ratio.toFixed(3))}`
}

export type ParseScaleResult = { ok: true; ratio: number } | { ok: false; error: string }

const NUMBER = '(\\d+(?:\\.\\d+)?|\\.\\d+)'
const FRACTION =
  '(\\d+\\s*-\\s*\\d+\\/\\d+|\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+(?:\\.\\d+)?|\\.\\d+)'

/** `1-1/2`, `1 1/2`, `3/16`, `0.25` → number; NaN when a denominator is zero. */
function magnitude(text: string): number {
  const mixed = /^(\d+)\s*[-\s]\s*(\d+)\/(\d+)$/.exec(text)
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3])
  const fraction = /^(\d+)\/(\d+)$/.exec(text)
  if (fraction) return Number(fraction[1]) / Number(fraction[2])
  return Number(text)
}

/**
 * Parses a typed scale: a preset label, `1:50`, `1/4" = 1'-0"`, `1" = 10'`, a bare fraction of an
 * inch per foot in imperial designs (`1/4`) or a bare ratio (`48`). The result is finite and > 0.
 */
export function parseScale(input: string, units: DisplayUnits): ParseScaleResult {
  const text = input.trim().replace(/[′’]/g, "'").replace(/[″“”]/g, '"')
  const invalid: ParseScaleResult = {
    ok: false,
    error: 'Enter a scale such as 1/4" = 1\'-0", 1" = 10\' or 1:50.',
  }
  const done = (ratio: number): ParseScaleResult =>
    Number.isFinite(ratio) && ratio > 0 ? { ok: true, ratio } : invalid
  const preset = Object.values(SCALE_PRESETS)
    .flat()
    .find((p) => p.label.replace(/[′]/g, "'").replace(/[″]/g, '"') === text)
  if (preset) return { ok: true, ratio: preset.ratio }
  const ratio = new RegExp(`^${NUMBER}\\s*:\\s*${NUMBER}$`).exec(text)
  if (ratio) return done(Number(ratio[2]) / Number(ratio[1]))
  // <paper>" = <feet>'[-<inches>"]
  const imperial = new RegExp(
    `^${FRACTION}\\s*"\\s*=\\s*${NUMBER}\\s*'(?:\\s*-?\\s*${NUMBER}\\s*")?$`,
  ).exec(text)
  if (imperial) {
    const paperInches = magnitude(imperial[1].trim())
    const modelInches = Number(imperial[2]) * 12 + Number(imperial[3] ?? 0)
    return done(modelInches / paperInches)
  }
  const bare = new RegExp(`^${FRACTION}$`).exec(text)
  if (bare) {
    const value = magnitude(bare[1].trim())
    // A bare fraction in an imperial design is inches of paper per foot of model.
    if (units === 'imperial' && /\//.test(bare[1])) return done(12 / value)
    return done(value)
  }
  return invalid
}
