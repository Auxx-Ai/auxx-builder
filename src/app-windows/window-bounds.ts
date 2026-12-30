/**
 * Where a window is on the screens (tile windows plan, TW9): one shape for the saved layout
 * (`WorkspaceWindow` in `src/shell/workspace/contracts.ts`) and the platform that places windows
 * (`Platform.tileWindows`), so neither imports the other.
 */

/** A window's outer rectangle in screen coordinates, device-independent pixels. */
export interface WindowBounds {
  x: number
  y: number
  width: number
  height: number
}
