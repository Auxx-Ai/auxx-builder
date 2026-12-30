import type { SwitchDocumentKind } from './app-switcher'

/**
 * The tab names' placeholders in the ribbon's tab row while an app's chunk loads, by tab: their
 * widths (no app bar, so no menu titles; drawn by the shell's ribbon row until the app lends its
 * ribbon).
 */
export const RIBBON_TAB_PLACEHOLDERS = {
  File: 'w-8',
  Home: 'w-10',
  Modify: 'w-11',
  View: 'w-8',
  Manage: 'w-12',
}

/**
 * The ribbon's skeleton: muted tab names in an empty tab row, nothing interactive. The tiles beside
 * it are the shell's and show while the chunk loads.
 */
export function RibbonTabsSkeleton() {
  return (
    <span className="ribbon-row-skeleton" aria-hidden="true" data-ribbon-skeleton="">
      {Object.entries(RIBBON_TAB_PLACEHOLDERS).map(([placeholder, width]) => (
        <span key={placeholder} className={`h-2.5 rounded-sm bg-muted ${width}`} />
      ))}
    </span>
  )
}

/**
 * The frame an app's routes show while its chunk loads, instead of a blank window: an empty sidebar
 * and the canvas background, in the classes and tokens of the real frame (`AppFrame`, UI style
 * guide section 7). It holds nothing interactive. The ribbon row above it is the shell's: its tiles
 * and an empty tab row (`RibbonTabsSkeleton`) until the app lends its ribbon; no app bar.
 */
export function AppSkeleton({ app }: { app: SwitchDocumentKind }) {
  return (
    <div role="status" aria-label="Loading" aria-busy="true" data-app-skeleton={app}>
      <main className="editor-layout properties-closed" aria-hidden="true">
        <div className="tools-panel border-r border-border bg-background" />
        <div className="scene-area">
          <div className="viewport" />
        </div>
      </main>
    </div>
  )
}
