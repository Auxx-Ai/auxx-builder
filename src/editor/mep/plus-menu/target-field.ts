/**
 * How a `pipe-plus` canvas measurement names its target in `field` (`targets.ts` places them).
 * Reads no design, so the measurement badges, which the PDF app shares, can use it.
 */
import type { CanvasMeasurement } from '../../measurement-types'

/** What a `+`, a `−` or a right-click acts on. */
export type PlusTarget =
  | { kind: 'pipe-end'; pipeId: string; end: 'start' | 'end' }
  /**
   * A fitting: `free` the index of a free side (`fittingFreeSides`), `unused` the index (into its
   * connector frames) of a connector holding no pipe; neither: the fitting as a whole (right-click,
   * and a coupling's `+`). `merge`: a coupling's `−`, which offers Merge.
   */
  | {
      kind: 'fitting'
      fittingId: string
      free?: number
      unused?: number
      merge?: true
    }
  /** A free, non-supply connector of a fixture or accessory. */
  | { kind: 'fixture'; instanceId: string; connectorId: string }

/** What the canvas `+` and `−` buttons call (`PipePlusBinding` of `binding.ts` adds the menu). */
export interface PlusButtonBinding {
  /** A drag of the `+` at an open end or a fitting's free opening: Continue at once. */
  drag: (target: PlusTarget) => void
  /**
   * A click on a `+` or `−`: no menu. An open end, a free opening or a fixture's connector
   * continues; a fitting's free side becomes the best branch fitting and continues from the new
   * opening, a single branch fitting's its double (a branch of another size is drawn with a bare
   * joint); a coupling's `+` rises from it; a coupling's `−` merges. The refusal, or null.
   */
  click: (target: PlusTarget) => string | null
}

/** The action of the `+` and `−` measurements. */
export const PIPE_PLUS_ACTION = 'pipe-plus' as const

/** `field` of a target's measurement (module comment). */
export function plusField(target: PlusTarget): string {
  if (target.kind === 'pipe-end') return `end:${target.end}`
  if (target.kind === 'fixture') return `fixture:${target.connectorId}`
  if (target.merge) return 'merge'
  if (target.free !== undefined) return `free:${target.free}`
  if (target.unused !== undefined) return `unused:${target.unused}`
  return 'fitting'
}

/** The target of a `pipe-plus` measurement, or null for another measurement. */
export function plusTargetOf(m: Pick<CanvasMeasurement, 'action' | 'itemId' | 'field'>) {
  if (m.action !== PIPE_PLUS_ACTION || !m.itemId || !m.field) return null
  const colon = m.field.indexOf(':')
  const kind = colon < 0 ? m.field : m.field.slice(0, colon)
  const value = colon < 0 ? undefined : m.field.slice(colon + 1)
  if (kind === 'fixture' && value)
    return {
      kind: 'fixture',
      instanceId: m.itemId,
      connectorId: value,
    } satisfies PlusTarget
  if (kind === 'end' && (value === 'start' || value === 'end'))
    return {
      kind: 'pipe-end',
      pipeId: m.itemId,
      end: value,
    } satisfies PlusTarget
  const index = Number(value)
  if (kind === 'free' && Number.isInteger(index))
    return {
      kind: 'fitting',
      fittingId: m.itemId,
      free: index,
    } satisfies PlusTarget
  if (kind === 'unused' && Number.isInteger(index))
    return {
      kind: 'fitting',
      fittingId: m.itemId,
      unused: index,
    } satisfies PlusTarget
  if (kind === 'fitting') return { kind: 'fitting', fittingId: m.itemId } satisfies PlusTarget
  if (kind === 'merge')
    return {
      kind: 'fitting',
      fittingId: m.itemId,
      merge: true,
    } satisfies PlusTarget
  return null
}

/** Whether a `pipe-plus` measurement is a `−`: a coupling's Merge (PMT16), nothing else (CR3). */
export const isMinusField = (field: string | undefined): boolean => field === 'merge'
