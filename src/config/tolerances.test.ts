import { describe, expect, it } from 'vitest'
import { NUMERIC_TOLERANCE_MM as POLICY_TOLERANCE } from './editor-policy'
import {
  CONTACT_TOLERANCE_MM,
  DEDUPE_GRID_MM,
  NUMERIC_TOLERANCE_MM,
  SEAM_TOLERANCE_MM,
  ZERO_ANGLE_RAD,
  ZERO_DISTANCE_MM,
} from './tolerances'

describe('tolerances', () => {
  it('re-exports the editor-policy numeric tolerance', () => {
    expect(NUMERIC_TOLERANCE_MM).toBe(POLICY_TOLERANCE)
  })

  it('takes contact wider than the numeric tolerance', () => {
    expect(CONTACT_TOLERANCE_MM).toBeGreaterThan(NUMERIC_TOLERANCE_MM)
  })

  it('joins overlay seams beyond the drift of the 1e-7 overlay grid', () => {
    expect(SEAM_TOLERANCE_MM).toBeGreaterThan(Math.SQRT2 * NUMERIC_TOLERANCE_MM)
    expect(SEAM_TOLERANCE_MM).toBeLessThanOrEqual(DEDUPE_GRID_MM)
  })

  it('has one zero distance and one zero angle for every tool (RF-GATE-5)', () => {
    expect(ZERO_DISTANCE_MM).toBeGreaterThan(NUMERIC_TOLERANCE_MM)
    expect(ZERO_ANGLE_RAD).toBeGreaterThan(0)
  })
})
