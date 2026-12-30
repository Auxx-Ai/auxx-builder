/**
 * One saved format's upgrade chain: an ordered list of named steps above a baseline. Step `i` reads
 * version `baseline + i` and writes `baseline + i + 1`, so a step's number is its place in the list
 * and never written by hand; the current version is `baseline + steps.length`.
 *
 * `upgrade` refuses, atomically, anything that is not a document at a supported version (older
 * than the baseline or newer than the current version), then runs the steps from the document's
 * version on a single copy: each step's `refuses` first (the first path it reports refuses the
 * file), then its `up`, then the version is raised. The input is never changed. A document already
 * at the current version is returned as it is. Validation is the caller's, once, on the result
 * (SU5): steps do not validate.
 */

// biome-ignore lint/suspicious/noExplicitAny: a stored document has no current type
export type Json = Record<string, any>

/** One step: from the version before it to its own. */
export interface UpgradeStep<Id extends string = string> {
  /** The feature's id (`'text-fonts'`); docs and plans name the step by it. */
  readonly id: Id
  /** Where `document` (at the source version) holds data the source version cannot hold. */
  readonly refuses?: (document: Json) => string[]
  /** Rewrites the chain's copy of `document` from the source shape to the step's. */
  readonly up?: (document: Json) => void
}

/** Why `upgrade` refused a document (the input is unchanged). */
export class UpgradeRefusal extends Error {
  constructor(
    message: string,
    readonly reason: 'not-a-document' | 'older' | 'newer' | 'refused',
  ) {
    super(message)
    this.name = 'UpgradeRefusal'
  }
}

export interface UpgradeChainOptions<Id extends string> {
  /** The field holding the version (`'schemaVersion'`, `'pdfSchemaVersion'`, …). */
  readonly versionKey: string
  /** The oldest supported version: the steps start here (SU9). */
  readonly baseline: number
  readonly steps: readonly UpgradeStep<Id>[]
  /** The format's noun in messages ("design", "PDF document", …). */
  readonly noun: string
}

export interface UpgradeChain<Id extends string = string> {
  readonly versionKey: string
  readonly baseline: number
  /** `baseline + steps.length`. */
  readonly current: number
  readonly steps: readonly UpgradeStep<Id>[]
  /** Every version `upgrade` reads, oldest first, the current one last. */
  readonly supported: readonly number[]
  /** The version step `id` reads (its source); its result is one more. */
  sourceOf(id: Id): number
  /** Whether `value` is a document at a version this chain reads. */
  reads(value: unknown): boolean
  /** The version of `value`, when it has one. */
  versionOf(value: unknown): number | undefined
  /** `value` at the current version (see the module comment). */
  upgrade(value: unknown): unknown
}

const isPlainObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function createUpgradeChain<Id extends string>(
  options: UpgradeChainOptions<Id>,
): UpgradeChain<Id> {
  const { versionKey, baseline, steps, noun } = options
  const ids = new Set<string>()
  for (const step of steps) {
    if (ids.has(step.id)) throw new Error(`Upgrade step ${step.id} is listed twice`)
    ids.add(step.id)
  }
  const current = baseline + steps.length
  const supported = Array.from({ length: steps.length + 1 }, (_, i) => baseline + i)
  const versionOf = (value: unknown): number | undefined => {
    if (!isPlainObject(value)) return undefined
    const version = value[versionKey]
    return typeof version === 'number' && Number.isInteger(version) ? version : undefined
  }
  return {
    versionKey,
    baseline,
    current,
    steps,
    supported,
    versionOf,
    sourceOf(id) {
      const index = steps.findIndex((step) => step.id === id)
      if (index < 0) throw new Error(`No upgrade step ${id}`)
      return baseline + index
    },
    reads(value) {
      const version = versionOf(value)
      return version !== undefined && version >= baseline && version <= current
    },
    upgrade(value) {
      if (!isPlainObject(value))
        throw new UpgradeRefusal(`A ${noun} must be an object.`, 'not-a-document')
      const version = versionOf(value)
      if (version === undefined)
        throw new UpgradeRefusal(`This ${noun} has no ${versionKey}.`, 'not-a-document')
      if (version > current)
        throw new UpgradeRefusal(
          `This ${noun} was saved by a newer version of Auxx and cannot be opened here. It has not been changed.`,
          'newer',
        )
      if (version < baseline)
        throw new UpgradeRefusal(
          `This ${noun} was saved by an older version of Auxx that is no longer supported. It has not been changed.`,
          'older',
        )
      if (version === current) return value
      const copy = structuredClone(value)
      for (let index = version - baseline; index < steps.length; index++) {
        const step = steps[index]
        const refused = step.refuses?.(copy) ?? []
        if (refused.length)
          throw new UpgradeRefusal(
            `This ${noun} (${versionKey} ${baseline + index}) holds data its version cannot hold (${step.id}: ${refused[0]}). It has not been changed.`,
            'refused',
          )
        step.up?.(copy)
        copy[versionKey] = baseline + index + 1
      }
      return copy
    },
  }
}
