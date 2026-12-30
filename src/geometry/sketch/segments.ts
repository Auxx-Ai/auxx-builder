/**
 * Robust 2D primitives for the shared sketch engine. The primitives live in `geometry/vec2` and are
 * re-exported here so sketch code and its importers keep one entry point.
 */
import { NUMERIC_TOLERANCE_MM } from '../../config/tolerances'

export const SKETCH_TOLERANCE_MM = NUMERIC_TOLERANCE_MM

export * from '../vec2'
