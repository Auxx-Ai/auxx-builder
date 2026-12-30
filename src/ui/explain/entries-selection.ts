/**
 * Selection options rows (pilot): the Builder's and the PDF app's. Keyed by preference id, or
 * `selection.<row>` for rows without one (Select Multiple, Select layers and Select features, kept
 * for the session only). Owned by `EC-2`.
 *
 * Defaults come from the preference registry, so a card cannot disagree with Reset. The PDF rows
 * reuse the Builder's pictures where the behaviour is the same, with sentences about markups.
 */
import { PREFERENCE_DEFINITIONS, type PreferenceValues } from '../../shell/preferences/registry'
import type { ExplainEntry, ExplainFact, ExplainId, ExplainPicture } from './types'

type BooleanPreferenceId = {
  [K in keyof PreferenceValues]: PreferenceValues[K] extends boolean ? K : never
}[keyof PreferenceValues]

const defaultOf = (id: BooleanPreferenceId): ExplainFact => ({
  label: 'Default',
  value: PREFERENCE_DEFINITIONS[id].default === true ? 'On' : 'Off',
})
/** Select Multiple, Select layers and Select features are session switches: each session starts off. */
const SESSION_DEFAULT: ExplainFact = { label: 'Default', value: 'Off' }
const shortcut = (chord: string): ExplainFact => ({ label: 'Shortcut', value: chord })

const pair = (name: string): ExplainPicture => ({
  kind: 'pair',
  off: `selection/${name}/off`,
  on: `selection/${name}/on`,
})
const animated = (name: string): ExplainPicture => ({ kind: 'animated', key: `selection/${name}` })

export const SELECTION_EXPLAIN_ENTRIES: Readonly<Record<ExplainId, ExplainEntry>> = {
  // Shared by both apps' menus (the row is drawn by the shared `SelectionOptionsMenu`).
  'selection.selectMultiple': {
    sentence:
      'Each click adds to the selection instead of replacing it, without holding a modifier key.',
    picture: animated('selectMultiple'),
    facts: [SESSION_DEFAULT, shortcut('SM')],
  },
  'selection.excludedGroups': {
    sentence:
      'Choose which kinds of item a click, hover or marquee can pick. Kinds turned off are still reached by Tab and the Objects panel.',
    facts: [{ label: 'Default', value: 'Everything pickable' }],
  },
  'selection.selectThrough': {
    sentence:
      'A click picks the item under the cursor even when it sits behind a wall, floor or other geometry. Off, only what is visible in front can be picked.',
    picture: animated('selectThrough'),
    facts: [
      defaultOf('selection.selectThrough'),
      { label: 'Applies to', value: 'Isometric views' },
    ],
  },
  'selection.selectLocked': {
    sentence:
      'Locked items can be selected with a click or a marquee, and stay read-only. Off, they are skipped and reached only by Tab and the Objects panel.',
    picture: pair('selectLocked'),
    facts: [defaultOf('selection.selectLocked')],
  },
  'selection.selectByFace': {
    sentence:
      'A click anywhere inside a drawn floor selects it. Off, a floor is selected by clicking its edges.',
    picture: pair('selectByFace'),
    facts: [defaultOf('selection.selectByFace')],
  },
  'selection.selectLayers': {
    sentence:
      'A click selects one layer of a wall, floor or roof instead of the whole item, so that layer can be changed on its own.',
    picture: pair('selectLayers'),
    facts: [SESSION_DEFAULT, shortcut('LY')],
  },
  'selection.selectFeatures': {
    sentence: 'A click selects a single face, edge or point of a part instead of the whole part.',
    picture: pair('selectFeatures'),
    facts: [
      SESSION_DEFAULT,
      shortcut('SF'),
      { label: 'Applies to', value: "3D families and a 3D object's edit mode" },
    ],
  },
  'selection.featureCandidates': {
    sentence:
      'While picking faces, edges and points, the ones a click can take are drawn faintly, so you see what is pickable before you click.',
    picture: pair('featureCandidates'),
    facts: [defaultOf('selection.featureCandidates')],
  },
  'selection.featureChip': {
    sentence:
      'A small label at the cursor names the face, edge or point under it. Off, a label shows only to say why a pick is refused.',
    picture: pair('featureChip'),
    facts: [defaultOf('selection.featureChip')],
  },
  'selection.selectGroupMembers': {
    sentence:
      'A click on a member of a group selects that member instead of the whole group. Edit group still changes every copy.',
    picture: animated('selectGroupMembers'),
    facts: [defaultOf('selection.selectGroupMembers')],
  },
  'selection.dragOnSelection': {
    sentence:
      'Pressing on an item that is not selected and dragging moves it straight away. Off, that drag draws a selection box instead; selected items still move.',
    picture: animated('dragOnSelection'),
    facts: [defaultOf('selection.dragOnSelection')],
  },
  'selection.semiTransparent': {
    sentence: 'Selected items are drawn see-through, so what is behind them stays visible.',
    picture: pair('semiTransparent'),
    facts: [defaultOf('selection.semiTransparent')],
  },

  // The PDF app: its own preferences, the Builder's pictures.
  'selection.pdfExcludedGroups': {
    sentence:
      'Choose which kinds of item a click, hover, marquee or Select All can pick. Kinds turned off are still reached by Tab, the Markups List and the Drawing index.',
    facts: [{ label: 'Default', value: 'Everything pickable' }],
  },
  'selection.pdfSelectLocked': {
    sentence:
      'Locked markups can be selected with a click or a marquee, but their changes are refused. Off, they are reached only by Tab and the Markups List.',
    picture: pair('selectLocked'),
    facts: [defaultOf('selection.pdfSelectLocked')],
  },
  'selection.pdfSelectGroupMembers': {
    sentence:
      'A click on a markup that belongs to a group selects that markup instead of the whole group.',
    picture: animated('selectGroupMembers'),
    facts: [defaultOf('selection.pdfSelectGroupMembers')],
  },
  'selection.pdfDragOnSelection': {
    sentence:
      'Pressing on a markup that is not selected and dragging moves it straight away. Off, that drag draws a selection box instead; selected markups still move.',
    picture: animated('dragOnSelection'),
    facts: [defaultOf('selection.pdfDragOnSelection')],
  },
}
