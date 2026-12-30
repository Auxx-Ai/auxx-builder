import type { Vec3 } from '../geometry/vec3'

/** A cursor ray in world millimeters. */
export interface CursorRay {
  origin: Vec3
  direction: Vec3
}
