/**
 * Gridline positions taken from the dimension strings (improvement log IL-58, `read_grids { snap:
 * 'dimensions' }`). A gridline read from the linework sits within about a millimetre of where its
 * dimension puts it (31′-9″ measured as 9,676.4 mm against 9,677.4 mm); a model wants the
 * dimensioned value. Pure: gridlines in real millimetres (the frame of `read_grids`) in, moved
 * gridlines out.
 *
 * Per family, the neighbour spacings are chained from the family's anchor (the gridline through
 * the origin crossing, else the family's first): a spacing whose dimension agrees with the measured
 * one within the tolerance takes the dimension's value, the others stay measured. Each gridline
 * moves square to its family by the difference, so the origin crossing stays at 0, 0.
 */
import type { Point2 } from '../../geometry/vec2'

export interface RealGridline {
  name: string
  start: Point2
  end: Point2
}

export interface SnapFamily {
  names: readonly string[]
  /** Neighbour spacings in `names` order, with the dimension's value when one was matched. */
  spacings: readonly {
    from: string
    to: string
    spacingMm: number | null
    dimensionMm: number | null
  }[]
}

export interface SnappedSpacing {
  from: string
  to: string
  /** The spacing used: the dimension's value where it agreed, else the measured one. */
  spacingMm: number
  measuredMm: number
  snapped: boolean
}

export interface GridSnapResult {
  /** Gridlines moved onto the dimensioned positions, by name (as given otherwise). */
  lines: Map<string, RealGridline>
  spacings: SnappedSpacing[]
  /** How far each gridline moved, mm in x and y (only those that moved). */
  moved: Map<string, Point2>
}

/**
 * The gridlines with their spacings taken from the dimensions within `toleranceMm` (see the module
 * comment). `anchors` names the gridlines that stay where they are (the origin's).
 */
export function snapGridsToDimensions(
  lines: readonly RealGridline[],
  families: readonly SnapFamily[],
  toleranceMm: number,
  anchors: readonly string[] = [],
): GridSnapResult {
  const byName = new Map<string, RealGridline>()
  const repeated = new Set<string>()
  for (const line of lines) {
    if (byName.has(line.name)) repeated.add(line.name)
    byName.set(line.name, line)
  }
  const out = new Map(byName)
  const spacings: SnappedSpacing[] = []
  const moved = new Map<string, Point2>()
  for (const family of families) {
    const members = family.names.map((name) => byName.get(name))
    // A family with a name read twice (two drawings) or a gridline missing is left as measured.
    if (members.some((m) => !m) || family.names.some((n) => repeated.has(n))) continue
    const first = members[0]!
    const dx = first.end.x - first.start.x
    const dy = first.end.y - first.start.y
    const length = Math.hypot(dx, dy)
    if (length < 1e-9) continue
    const normal = { x: -dy / length, y: dx / length }
    const across = (line: RealGridline) => line.start.x * normal.x + line.start.y * normal.y
    const measured = members.map((m) => across(m!))
    const wanted = [measured[0]]
    for (let k = 1; k < members.length; k++) {
      const step = measured[k] - measured[k - 1]
      const spacing = family.spacings[k - 1]
      const dimension = spacing?.dimensionMm ?? null
      const snapped = dimension !== null && Math.abs(Math.abs(step) - dimension) <= toleranceMm
      const used = snapped ? dimension : Math.abs(step)
      wanted.push(wanted[k - 1] + Math.sign(step || 1) * used)
      spacings.push({
        from: family.names[k - 1],
        to: family.names[k],
        spacingMm: used,
        measuredMm: Math.abs(step),
        snapped,
      })
    }
    // Hold the anchor (the origin's gridline in this family, else the first) in place.
    const anchor = Math.max(
      0,
      family.names.findIndex((name) => anchors.includes(name)),
    )
    const shift = measured[anchor] - wanted[anchor]
    members.forEach((member, k) => {
      const by = wanted[k] + shift - measured[k]
      if (Math.abs(by) < 1e-6) return
      moved.set(member!.name, { x: normal.x * by, y: normal.y * by })
      out.set(member!.name, {
        name: member!.name,
        start: { x: member!.start.x + normal.x * by, y: member!.start.y + normal.y * by },
        end: { x: member!.end.x + normal.x * by, y: member!.end.y + normal.y * by },
      })
    })
  }
  return { lines: out, spacings, moved }
}
