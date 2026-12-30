/**
 * Selection and editing (pdf-app-split.md wave 2): the PDF app runtime feature for the highlights
 * and flashes, the text-selection commands, match properties, the arrow-key nudge, the text and
 * dimension commands, Create Similar and types, groups and images, Snapshot, page labels and
 * signatures, paste and Paste Special with the clipboard base point, and the selection reasons and
 * bar.
 *
 * The cluster is spread through the root, so it is one module per part, each its own
 * `definePdfAppFeature('selection-editing.<part>')` created by its thin hook at the position the
 * code had in `pdf-app.tsx` (the hook order and the effects' order stay as they were). This file
 * names the parts in root order.
 */
export { highlightsFeature } from './highlights'
export { pasteStateFeature } from './paste-state'
export { selectTextStateOf, textSelectionFeature } from './text-selection'
export { selectionReasonsFeature } from './selection-reasons'
export { matchPropertiesFeature } from './match-properties'
export { nudgeFeature } from './nudge'
export { textCommandsFeature } from './text-commands'
export { similarAndTypesFeature } from './similar-and-types'
export { groupsImagesFeature } from './groups-images'
export { snapshotSignaturesFeature } from './snapshot-signatures'
export { pasteFeature } from './paste'
export { selectionBarFeature } from './selection-bar'
export { pasteEventsFeature } from './paste-events'
