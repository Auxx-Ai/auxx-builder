/**
 * Simplify's chord and words shared by both apps, without the geometry, so the action tables read
 * them without loading the session code.
 */

/**
 * The chord of Simplify in both apps, in sessions too. The plan's `SM` is Select Multiple in both
 * apps, so Simplify takes `SN` (Simplify Nodes).
 */
export const SKETCH_SIMPLIFY_CHORD = 'sn'

/** Said when there is nothing the safe cleanup removes. */
export const SKETCH_SIMPLIFY_NOTHING_MESSAGE =
  'Nothing to simplify: no doubled nodes and no nodes on straight edges.'

// ── The special tools ───────────────────────────────────────

/** The special tools' ids, in the ▾ menu's order (`SimplifyToolId` of the core). */
export type SimplifyToolKey = 'steps' | 'sharpen' | 'square' | 'fewer' | 'spikes'

/** What a special tool's value is: a length, an angle, or none (Remove spikes applies at once). */
export type SimplifyToolValueKind = 'length' | 'angle' | null

export interface SimplifyToolWords {
  id: SimplifyToolKey
  /** The ▾ menu's entry ("Straighten steps…"). */
  label: string
  /** The short bar's title ("Straighten steps"). */
  title: string
  /** The ▾ menu's second line. */
  description: string
  /** The value field's label ("Steps under"); null: no value. */
  valueLabel: string | null
  value: SimplifyToolValueKind
}

export const SIMPLIFY_TOOLS: readonly SimplifyToolWords[] = [
  {
    id: 'steps',
    label: 'Straighten steps…',
    title: 'Straighten steps',
    description: 'Steps and notches under a length',
    valueLabel: 'Steps under',
    value: 'length',
  },
  {
    id: 'sharpen',
    label: 'Sharpen corners…',
    title: 'Sharpen corners',
    description: 'Short edges become the corner they cut',
    valueLabel: 'Edges under',
    value: 'length',
  },
  {
    id: 'square',
    label: 'Square corners…',
    title: 'Square corners',
    description: 'Near-90° corners made exact',
    valueLabel: 'Within',
    value: 'angle',
  },
  {
    id: 'fewer',
    label: 'Fewer nodes…',
    title: 'Fewer nodes',
    description: 'Within a distance (wavy, traced outlines)',
    valueLabel: 'Within',
    value: 'length',
  },
  {
    id: 'spikes',
    label: 'Remove spikes',
    title: 'Remove spikes',
    description: 'Out-and-back edges, applies at once',
    valueLabel: null,
    value: null,
  },
]

export const simplifyToolWords = (id: SimplifyToolKey): SimplifyToolWords =>
  SIMPLIFY_TOOLS.find((tool) => tool.id === id)!

/** A special tool's counts, as its bar and toast say them. */
export interface SimplifyToolCounts {
  /** The tool's own count (`SimplifyReport.changes`): steps, corners, spikes. */
  changes: number
  /** Nodes that go, over every chain acted on. */
  removed: number
  /** Nodes that move. */
  moved: number
  /** Nodes of the chains acted on before. */
  nodes: number
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/**
 * The bar's lead ("Straightens 2 steps, removes 3 of 21 nodes"), before the area and length change.
 * With nothing to change: "Nothing to change at this value".
 */
export function simplifyToolLead(tool: SimplifyToolKey, counts: SimplifyToolCounts): string {
  const { changes, removed, moved, nodes } = counts
  if (!removed && !moved) return 'Nothing to change at this value'
  const of = `removes ${removed} of ${plural(nodes, 'node', 'nodes')}`
  switch (tool) {
    case 'steps':
      return `Straightens ${plural(changes, 'step', 'steps')}, ${of}`
    case 'sharpen':
      return `Sharpens ${plural(changes, 'corner', 'corners')}, ${of}`
    case 'square':
      return `Moves ${plural(moved, 'node', 'nodes')} onto square, ${of}`
    case 'fewer':
      return of.charAt(0).toUpperCase() + of.slice(1)
    case 'spikes':
      return `Removes ${plural(changes, 'spike', 'spikes')}, ${of}`
  }
}

/** Remove spikes' toast ("Removed 2 spikes: 4 nodes · area unchanged"), `change` the change text. */
export const simplifySpikesToast = (counts: SimplifyToolCounts, change: string): string =>
  `Removed ${plural(counts.changes, 'spike', 'spikes')}: ${plural(counts.removed, 'node', 'nodes')} · ${change}`

/** Said when Remove spikes finds none. */
export const SIMPLIFY_NO_SPIKES_MESSAGE = 'No spikes to remove.'

/** One part of the bar's change ("Area −106 SF"): red when the value changes. */
export interface SimplifyChangePart {
  text: string
  changed: boolean
}

/** What a special tool's short bar says (the title is the tool's). */
export interface SimplifyToolSummary {
  lead: string
  /** "Area −106 SF", "Perimeter −19′-4″" (or "Area unchanged"). */
  parts: readonly SimplifyChangePart[]
  /** "1 kept: its edges carry different tags", or null. */
  kept: string | null
  /** Nodes that go or move: 0 leaves Apply with nothing to do. */
  count: number
}

/**
 * The parts of a change from the displayed values before and after (`written` writes a value as the
 * app shows it): "unchanged" when they write the same, else the signed difference.
 */
export function simplifyChangeParts(
  values: readonly {
    name: string
    before: number
    after: number
    written: (value: number) => string
  }[],
): SimplifyChangePart[] {
  return values.map(({ name, before, after, written }) => {
    const changed = written(before) !== written(after)
    const delta = after - before
    return {
      text: changed
        ? `${name} ${delta < 0 ? '−' : '+'}${written(Math.abs(delta))}`
        : `${name} unchanged`,
      changed,
    }
  })
}

// ── Remembered values (G7: "the value is remembered per tool") ─────────────────────────────────

/** Each value tool's last value: lengths in the app's units (see the app), the angle in radians. */
export type SimplifyToolValues = Record<Exclude<SimplifyToolKey, 'spikes'>, number>

/** Where an app keeps the values (tests pass `memorySimplifyTools`). */
export interface SimplifyToolMemory {
  read(): SimplifyToolValues
  write(values: SimplifyToolValues): void
}

/** The policy defaults as remembered values (`PDF_SIMPLIFY`, `SKETCH_SIMPLIFY`). */
export const simplifyToolDefaults = (policy: {
  stepsUnderMm: number
  sharpenUnderMm: number
  squareWithinRadians: number
  fewerNodesWithinMm: number
}): SimplifyToolValues => ({
  steps: policy.stepsUnderMm,
  sharpen: policy.sharpenUnderMm,
  square: policy.squareWithinRadians,
  fewer: policy.fewerNodesWithinMm,
})

/** The valid part of a stored value over the defaults. */
export function restoreSimplifyTools(
  value: unknown,
  defaults: SimplifyToolValues,
): SimplifyToolValues {
  const out = { ...defaults }
  if (!value || typeof value !== 'object') return out
  const stored = value as Record<string, unknown>
  if (stored.version !== 1) return out
  for (const key of Object.keys(out) as (keyof SimplifyToolValues)[]) {
    const candidate = stored[key]
    if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0)
      out[key] = candidate
  }
  return out
}

/** A memory of its own (tests, and where no storage is wanted). */
export function memorySimplifyTools(defaults: SimplifyToolValues): SimplifyToolMemory {
  let saved = { ...defaults }
  return {
    read: () => ({ ...saved }),
    write: (values) => {
      saved = { ...values }
    },
  }
}
