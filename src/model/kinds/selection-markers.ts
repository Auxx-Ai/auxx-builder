/**
 * The part markers of selection ids and the ids built from them (the grammar is in
 * `selection-id.ts`, which re-exports these). Apart and import-free so code shared with the PDF app
 * (`scene/interaction/pick-registry.ts`) loads no record code (PDF-2 brief, P2-e).
 */
export const SEGMENT_MARKER = '#segment:'
export const TITLE_MARKER = '#title'
/** A view's crop region frame, selected on the canvas (`<viewId>#crop`). */
export const CROP_MARKER = '#crop'
export const CHILD_MARKER = '#child:'
export const MEMBER_MARKER = '#member'
/** Schema 72: one layer of a wall, floor or roof (`<hostId>#layer:<layerId>`). */
export const LAYER_MARKER = '#layer:'
/**
 * Feature picking: one face, edge, axis or point of an owner (`<ownerId>#feature:<encoded
 * reference>`), the reference URI-encoded JSON so the tail holds no `#`. The owner is any selection
 * id (a family's part, a placed object's child, later a wall).
 */
export const FEATURE_MARKER = '#feature:'
/** A reference section viewer placed independently of its target view's own cut. */
export const SECTION_REFERENCE_MARKER = '#section-reference:'
/**
 * Railings (schema 109, SQ5): one baluster, post or bracket copy of a railing
 * (`<railingId>#copy:<index>`), `index` its stable station index in the layout. A copy is no
 * record; Tab selects it read-only.
 */
export const COPY_MARKER = '#copy:'
/** One editable top rail or handrail by its stable type component ID. */
export const CONTINUOUS_RAIL_MARKER = '#continuous-rail:'
/**
 * Stairs (schema 112): one run, landing or support of a stair (`<stairId>#run:<runId>`,
 * `<stairId>#landing:<landingId>`, `<stairId>#support:<runId>:<left|right|middle>`). A part is no
 * record; Tab selects it.
 */
export const RUN_MARKER = '#run:'
export const LANDING_MARKER = '#landing:'
export const SUPPORT_MARKER = '#support:'
/**
 * Phases: a demolished length of a wall by its index in the wall's `demolishedRanges`
 * (`<wallId>#range:<index>`). A range is no record; a click on the selected wall over it selects
 * it, with grips at its ends.
 */
export const RANGE_MARKER = '#range:'
/**
 * Design links: one element of a linked design, by its record id in the link's snapshot
 * (`<linkId>#linked:<recordId>`). The element is no record of the open design; Tab selects it
 * read-only, and it is its own selection (never its link).
 */
export const LINKED_MARKER = '#linked:'
/**
 * Curtain walls: one grid line, mullion or panel of a curtain wall by its layout key (CTW6),
 * `<wallId>#curtain:grid:<lineKey>`, `#curtain:mullion:<segmentKey>`, `#curtain:panel:<cellKey>`. A
 * part is no record; Tab selects it.
 */
export const CURTAIN_MARKER = '#curtain:'
/**
 * Parts (design step `parts`): one part of a source with a part maker,
 * `<hostId>#part:<layerId|->/<cellKey>[/<cellKey>…]` (one cell key per maker from the root down). A
 * part is no record; its maker saves its edits. The grammar is `../parts.ts` (no runtime imports).
 */
export { PART_MARKER } from '../parts'
/**
 * Rebar: one bar of a rebar set (`<setId>#bar:<index>`) or of an area or path system, by its layer
 * or slot key (`<systemId>#bar:<key>:<index>`). A bar is no record; Tab or a click on its selected
 * set selects it, and its set or system saves its edits.
 */
export const BAR_MARKER = '#bar:'
export const CURTAIN_PART_KINDS = ['grid', 'mullion', 'panel'] as const
export type CurtainPartKind = (typeof CURTAIN_PART_KINDS)[number]

/** A set's bar (`key` absent) or a system's bar of layer or slot `key`. */
export const barSelectionId = (ownerId: string, index: number, key?: string): string =>
  key === undefined ? `${ownerId}${BAR_MARKER}${index}` : `${ownerId}${BAR_MARKER}${key}:${index}`
export const segmentSelectionId = (ownerId: string, vertexId: string): string =>
  `${ownerId}${SEGMENT_MARKER}${vertexId}`
export const titleSelectionId = (viewportId: string): string => `${viewportId}${TITLE_MARKER}`
export const cropSelectionId = (viewId: string): string => `${viewId}${CROP_MARKER}`
export const childSelectionId = (objectId: string, childId: string): string =>
  `${objectId}${CHILD_MARKER}${childId}`
export const memberPickId = (memberId: string): string => `${memberId}${MEMBER_MARKER}`
export const layerSelectionId = (hostId: string, layerId: string): string =>
  `${hostId}${LAYER_MARKER}${layerId}`
export const railingCopySelectionId = (railingId: string, index: number): string =>
  `${railingId}${COPY_MARKER}${index}`
export const continuousRailSelectionId = (railingId: string, componentId: string): string =>
  `${railingId}${CONTINUOUS_RAIL_MARKER}${componentId}`
export const stairRunSelectionId = (stairId: string, runId: string): string =>
  `${stairId}${RUN_MARKER}${runId}`
export const stairLandingSelectionId = (stairId: string, landingId: string): string =>
  `${stairId}${LANDING_MARKER}${landingId}`
export const stairSupportSelectionId = (
  stairId: string,
  runId: string,
  side: 'left' | 'right' | 'middle',
): string => `${stairId}${SUPPORT_MARKER}${runId}:${side}`
export const wallRangeSelectionId = (wallId: string, index: number): string =>
  `${wallId}${RANGE_MARKER}${index}`
export const linkedElementSelectionId = (linkId: string, recordId: string): string =>
  `${linkId}${LINKED_MARKER}${recordId}`
export const curtainPartSelectionId = (
  wallId: string,
  part: CurtainPartKind,
  key: string,
): string => `${wallId}${CURTAIN_MARKER}${part}:${key}`
export const featureSelectionId = (ownerId: string, reference: object): string =>
  `${ownerId}${FEATURE_MARKER}${encodeURIComponent(JSON.stringify(reference))}`
