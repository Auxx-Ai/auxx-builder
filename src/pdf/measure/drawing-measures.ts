/**
 * The drawing's quantities by name, the one list: what pricing and the agent read of an object
 * (`takeoffMeasures`) and, where `formula` is on, what a field's formula reads by name
 * (`realMeasureNamed`). In `AGENT_TAKEOFF_MEASURES` order. Every one sums over objects, so a size
 * of one object belongs in `sizeMeasures` instead. Off for formulas: what is itself worked out from
 * a formula field of the same name (Volume, Wall area, Contact area) and the wall's deduction.
 */
import type { AgentTakeoffMeasure } from '../../agent/core/quantities'
import type { RealQuantities } from './quantities'

export interface DrawingMeasure {
  name: string
  quantity: AgentTakeoffMeasure['quantity']
  pick: (quantities: RealQuantities) => number | undefined
  formula: boolean
}

const measure = (
  name: string,
  quantity: DrawingMeasure['quantity'],
  pick: DrawingMeasure['pick'],
  formula = true,
): DrawingMeasure => ({ name, quantity, pick, formula })

export const DRAWING_MEASURES: readonly DrawingMeasure[] = [
  measure('Length', 'length', (q) => q.lengthMm),
  measure('Area', 'area', (q) => q.areaMm2),
  measure('Perimeter', 'length', (q) => q.perimeterMm),
  measure('Volume', 'volume', (q) => q.volumeMm3, false),
  measure('Count', 'count', (q) => q.count),
  measure('Wall area', 'wall-area', (q) => q.wallAreaMm2, false),
  measure('Plan area', 'area', (q) => q.planAreaMm2),
  measure('Enclosed area', 'area', (q) => q.enclosedAreaMm2),
  measure('Footprint area', 'area', (q) => q.footprintAreaMm2 ?? q.drawnAreaMm2),
  measure('Footprint perimeter', 'length', (q) => q.footprintPerimeterMm ?? q.drawnPerimeterMm),
  measure('Contact area', 'area', (q) => q.contactAreaMm2, false),
  measure('Segments', 'count', (q) => q.segmentCount),
  // A sized count's attached faces: the wall's forms behind it, deducted on the wall by hand.
  measure('Wall deduction', 'area', (q) => q.wallDeductAreaMm2, false),
  // The drawing gives every loop at once (WB48); a variable's Source picks one, and `Perimeter`
  // keeps reading what its rule says. Last: a saved name stays first (`AgentTakeoffMeasure.pick`).
  measure('Outer perimeter', 'length', (q) => q.loopLengths?.outerMm),
  measure('Hole perimeter', 'length', (q) => q.loopLengths?.innerMm),
  // takeoff-hole-fields.md, HF10: geometry, so `[Area]` stays net of every hole whatever it holds.
  measure('Hole count', 'count', (q) => q.holeCount),
  measure('Hole area', 'area', (q) => q.holeAreaMm2),
  measure('Total perimeter', 'length', (q) => q.loopLengths?.totalMm),
  // takeoff-sloped-and-volumes.md, VF3 and VF12.
  measure('Solid area', 'area', (q) => q.solidAreaMm2),
  measure('Bottom area', 'area', (q) => q.bottomAreaMm2),
  measure('Side area', 'area', (q) => q.sideAreaMm2),
]
