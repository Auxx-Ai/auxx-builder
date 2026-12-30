/** Revit's three cover faces of a host. */
export const REBAR_COVER_FACES = ['top', 'bottom', 'other'] as const
export type RebarCoverFace = (typeof REBAR_COVER_FACES)[number]

/**
 * A host's cover settings (`rebarCover` on walls, floors, beams and instances): a cover type id per
 * face; a missing face uses the design default for the host's category
 * (`DesignDocument.rebarSettings.defaultCover`).
 */
export type RebarHostCover = Partial<Record<RebarCoverFace, string>>
