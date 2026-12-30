/**
 * Simplify's ids and words, without the geometry, so the action table and the context menu read
 * them without loading the edit code.
 */
import {
  SKETCH_SIMPLIFY_CHORD,
  SKETCH_SIMPLIFY_NOTHING_MESSAGE,
} from '../../editor/sketch/core/simplify-meta'

/** The action of the selection bar's Simplify, the Edit menu, the right-click menu and the chord. */
export const PDF_SIMPLIFY_ACTION_ID = 'simplify'
/**
 * The chord, shared with the sketch sessions of both apps (`SKETCH_SIMPLIFY_CHORD`). The plan's
 * `SM` is Select Multiple in both apps, so Simplify takes `SN`.
 */
export const PDF_SIMPLIFY_CHORD = SKETCH_SIMPLIFY_CHORD
/** Said when the selection holds no node kind. */
export const PDF_SIMPLIFY_UNAVAILABLE =
  'Select an area, perimeter, Linear, polyline, polygon, cloud or zone.'
/** Said when the selection has nothing the safe cleanup removes. */
export const PDF_SIMPLIFY_NOTHING_MESSAGE = SKETCH_SIMPLIFY_NOTHING_MESSAGE
