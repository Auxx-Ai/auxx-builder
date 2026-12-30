/**
 * The tools-and-sessions feature's slots on the PDF app's results board (`../../results.ts`).
 *
 * Each slot is published by the root (`pdf-app.tsx`) right after the hook it is named after. A
 * `read` of a slot during render before its publisher ran in that render gives the previous
 * render's value: read such a slot only at event time.
 */
import type { useCountItemCommands, useCountItemPicks } from './use-count-items'
import type { useFormSession } from './use-form-session'
import type { useScaleCommands } from './use-scale-commands'
import type { useSketchCommands } from './use-sketch-commands'
import type { useCalibrationTools, useHostedTool, useTextTools } from './use-tool-assembly'
import type { useToolCommands } from './use-tools-sessions'

declare module '../../results' {
  interface PdfAppFeatureResults {
    /** Published by the root after `useTextTools`. */
    textTools: ReturnType<typeof useTextTools>
    /** Published by the root after `useCalibrationTools`. */
    calibrationTools: ReturnType<typeof useCalibrationTools>
    /** Published by the root after `useHostedTool`. */
    hostedTool: ReturnType<typeof useHostedTool>
    /** Published by the root after `useToolCommands`. */
    toolCommands: ReturnType<typeof useToolCommands>
    /** Published by the root after `useSketchCommands`. */
    sketchCommands: ReturnType<typeof useSketchCommands>
    /** Published by the root after `useFormSession`. */
    formSession: ReturnType<typeof useFormSession>
    /** Published by the root after `useCountItemCommands`. */
    countItemCommands: ReturnType<typeof useCountItemCommands>
    /** Published by the root after `useScaleCommands`. */
    scaleCommands: ReturnType<typeof useScaleCommands>
    /** Published by the root after `useCountItemPicks`. */
    countItemPicks: ReturnType<typeof useCountItemPicks>
  }
}
