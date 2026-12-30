/**
 * The mode keys of the transform tools' bars: one letter per option of a Mode field and per switch
 * of Mirror, Copy, Array and Offset, and in the PDF app of Fillet/Chamfer and Combine, live only
 * while the field shows on the visible bar, as the switch keys of Align and Trim are
 * (`BAR_SWITCH_KEYS`). A field takes its key by naming the mode (`barMode` on a switch or a choice
 * option), and the key runs what a click on it does.
 */
export type BarMode =
  | 'move-copy'
  | 'move-disjoin'
  | 'mirror-pick'
  | 'mirror-draw'
  | 'mirror-copy'
  | 'copy-last'
  | 'copy-original'
  | 'copy-multiple'
  | 'array-spacing'
  | 'array-fit'
  | 'array-linear'
  | 'array-radial'
  | 'array-center'
  | 'flip-left-right'
  | 'flip-up-down'
  | 'image-keep-proportions'
  | 'offset-numerical'
  | 'offset-graphical'
  | 'offset-copy'
  | 'fillet-fillet'
  | 'fillet-chamfer'
  | 'combine-merge'
  | 'combine-subtract'
  | 'combine-intersect'
  | 'demolish-whole'
  | 'demolish-layers'
  | 'demolish-range'
  | 'base-point'

/** The tool whose bar shows a mode: its keys form one registry group (`barKeyGroup`). */
const TOOL_OF: Readonly<
  Record<
    BarMode,
    | 'move'
    | 'mirror'
    | 'copy'
    | 'array'
    | 'offset'
    | 'fillet'
    | 'combine'
    | 'demolish'
    | 'flip'
    | 'image'
    | 'base-point'
  >
> = {
  'move-copy': 'move',
  'move-disjoin': 'move',
  'mirror-pick': 'mirror',
  'mirror-draw': 'mirror',
  'mirror-copy': 'mirror',
  'copy-last': 'copy',
  'copy-original': 'copy',
  'copy-multiple': 'copy',
  'array-spacing': 'array',
  'array-fit': 'array',
  'array-linear': 'array',
  'array-radial': 'array',
  'array-center': 'array',
  'flip-left-right': 'flip',
  'flip-up-down': 'flip',
  'image-keep-proportions': 'image',
  'offset-numerical': 'offset',
  'offset-graphical': 'offset',
  'offset-copy': 'offset',
  'fillet-fillet': 'fillet',
  'fillet-chamfer': 'fillet',
  'combine-merge': 'combine',
  'combine-subtract': 'combine',
  'combine-intersect': 'combine',
  'demolish-whole': 'demolish',
  'demolish-layers': 'demolish',
  'demolish-range': 'demolish',
  'base-point': 'base-point',
}

/**
 * One letter per mode, unique within its tool. Several start chords (DM, CO, MV, SP, FR, RO …), so
 * the key waits `chordWaitMs` for a second letter and the chord wins. In a sketch session C, L, R
 * and K are also bar keys of the drawing tools: while a mode with the letter shows, the letter is
 * the mode's (`canvasKeyLive`).
 */
export const BAR_MODE_KEYS: Readonly<Record<BarMode, string>> = Object.freeze({
  'move-copy': 'c',
  'move-disjoin': 'd',
  'mirror-pick': 'k',
  'mirror-draw': 'd',
  'mirror-copy': 'c',
  'copy-last': 'l',
  'copy-original': 'r',
  'copy-multiple': 'm',
  'array-spacing': 's',
  'array-fit': 'f',
  // Array kind: Linear, Radial, Pick center.
  'array-linear': 'l',
  'array-radial': 'r',
  'array-center': 'c',
  // Flip control's Direction (DFE3): Left–right, Up–down.
  'flip-left-right': 'h',
  'flip-up-down': 'v',
  // Image's Keep proportions.
  'image-keep-proportions': 'k',
  'offset-numerical': 'n',
  'offset-graphical': 'g',
  'offset-copy': 'c',
  'fillet-fillet': 'f',
  'fillet-chamfer': 'c',
  'combine-merge': 'm',
  'combine-subtract': 's',
  'combine-intersect': 'i',
  // Demolish's Mode: Whole, Layers, Range.
  'demolish-whole': 'w',
  'demolish-layers': 'l',
  'demolish-range': 'r',
  // Temporary base point: B.
  'base-point': 'b',
})

/** The actions' names. */
export const BAR_MODE_LABELS: Readonly<Record<BarMode, string>> = {
  'move-copy': 'Move: Copy',
  'move-disjoin': 'Move: Disjoin',
  'mirror-pick': 'Mirror: pick axis',
  'mirror-draw': 'Mirror: draw axis',
  'mirror-copy': 'Mirror: Copy',
  'copy-last': 'Copy: from last copy',
  'copy-original': 'Copy: from original',
  'copy-multiple': 'Copy: Multiple',
  'array-spacing': 'Array: Spacing',
  'array-fit': 'Array: Fit',
  'array-linear': 'Array: Linear',
  'array-radial': 'Array: Radial',
  'array-center': 'Array: Pick center',
  'flip-left-right': 'Flip control: Left–right',
  'flip-up-down': 'Flip control: Up–down',
  'image-keep-proportions': 'Image: Keep proportions',
  'offset-numerical': 'Offset: Numerical',
  'offset-graphical': 'Offset: Graphical',
  'offset-copy': 'Offset: Copy',
  'fillet-fillet': 'Fillet/Chamfer: Fillet',
  'fillet-chamfer': 'Fillet/Chamfer: Chamfer',
  'combine-merge': 'Combine: Merge',
  'combine-subtract': 'Combine: Subtract',
  'combine-intersect': 'Combine: Intersect',
  'demolish-whole': 'Demolish: Whole',
  'demolish-layers': 'Demolish: Layers',
  'demolish-range': 'Demolish: Range',
  'base-point': 'Base point',
}

export const BAR_MODES = Object.keys(BAR_MODE_KEYS) as readonly BarMode[]

/** The registry action of a mode key (`barKey` actions in the editor registry). */
export const barModeActionId = (mode: BarMode): `bar-mode-${BarMode}` => `bar-mode-${mode}`

/** The mode an action picks, or null when `id` is not a mode key action. */
export const barModeOf = (id: string): BarMode | null => {
  if (!id.startsWith('bar-mode-')) return null
  const mode = id.slice('bar-mode-'.length)
  return Object.hasOwn(BAR_MODE_KEYS, mode) ? (mode as BarMode) : null
}

/** The registry group of a mode's key (`barKeyGroup`). */
export const barModeKeyGroup = (mode: BarMode): string => `${TOOL_OF[mode]}-mode`

/** The key shown on a mode's button, uppercased ("D"). */
export const barModeKeyLabel = (mode: BarMode): string => BAR_MODE_KEYS[mode].toUpperCase()
