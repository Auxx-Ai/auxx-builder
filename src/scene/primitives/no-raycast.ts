/**
 * Raycast override for meshes and lines that must never be picked. Its children are still
 * raycast: a group with pickable children may take it.
 */
export const noRaycast = () => {}

/**
 * Raycast override for a node whose whole subtree is never picked (a leaf mesh or a purely visual
 * group): it returns `false`, so three.js and R3F skip its children too. Render-only meshes taking
 * it still occlude, as with `noRaycast` (`occlusionHits`, `isoDatumPointOccluded`).
 */
export const noRaycastSubtree = (): false => false
