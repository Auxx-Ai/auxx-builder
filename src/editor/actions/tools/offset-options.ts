/**
 * Offset's (OF) options, kept for the editor session (not saved) and shared by the editor tool
 * (`offset-tool.ts`) and the sketch sessions' Offset (`editor/sketch/modify-tools`). No imports, so
 * the record-free session tools can use them.
 */
export interface OffsetOptions {
  mode: 'numerical' | 'graphical'
  distanceMm: number
  copy: boolean
  /**
   * The Distance field was edited since the last placement: Graphical then takes the typed
   * distance and the cursor gives only the side.
   */
  typed?: boolean
  /**
   * A `distanceMm` of 0 means no distance yet rather than a refused one (the PDF sketch starts
   * blank): `offsetAwaitsDistance`. Absent: 0 is refused as ever.
   */
  blankAllowed?: boolean
}

export const DEFAULT_OFFSET_OPTIONS: Readonly<OffsetOptions> = Object.freeze({
  mode: 'numerical',
  distanceMm: 1000,
  copy: true,
})

export const sameOffsetOptions = (a: OffsetOptions, b: OffsetOptions): boolean =>
  a.mode === b.mode &&
  a.distanceMm === b.distanceMm &&
  a.copy === b.copy &&
  !a.typed === !b.typed &&
  !a.blankAllowed === !b.blankAllowed
