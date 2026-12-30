/**
 * The `selection-editing` feature's results on the PDF app's results board (`../../results.ts`).
 * Each slot is published by the root (`pdf-app.tsx`) right after the hook it is named after; a
 * reader during render must come after that hook in the root, else it reads at event time only.
 */
import type { useGroupsImages } from './use-groups-images'
import type { useHighlights } from './use-highlights'
import type { useMatchProperties } from './use-match-properties'
import type { useNudge } from './use-nudge'
import type { usePaste } from './use-paste'
import type { usePasteEvents } from './use-paste-events'
import type { usePasteState } from './use-paste-state'
import type { useSelectionBar } from './use-selection-bar'
import type { useSelectionReasons } from './use-selection-reasons'
import type { useSimilarAndTypes } from './use-similar-and-types'
import type { useSnapshotSignatures } from './use-snapshot-signatures'
import type { useTextCommands } from './use-text-commands'
import type { useTextSelection } from './use-text-selection'

declare module '../../results' {
  interface PdfAppFeatureResults {
    /** After `useHighlights`. */
    selectionEditingHighlights: ReturnType<typeof useHighlights>
    /** After `usePasteState`. */
    selectionEditingPasteState: ReturnType<typeof usePasteState>
    /** After `useTextSelection`. */
    selectionEditingTextSelection: ReturnType<typeof useTextSelection>
    /** After `useSelectionReasons`. */
    selectionEditingSelectionReasons: ReturnType<typeof useSelectionReasons>
    /** After `useMatchProperties`. */
    selectionEditingMatchProperties: ReturnType<typeof useMatchProperties>
    /** After `useNudge`. */
    selectionEditingNudge: ReturnType<typeof useNudge>
    /** After `useTextCommands`. */
    selectionEditingTextCommands: ReturnType<typeof useTextCommands>
    /** After `useSimilarAndTypes`. */
    selectionEditingSimilarAndTypes: ReturnType<typeof useSimilarAndTypes>
    /** After `useGroupsImages`. */
    selectionEditingGroupsImages: ReturnType<typeof useGroupsImages>
    /** After `useSnapshotSignatures`. */
    selectionEditingSnapshotSignatures: ReturnType<typeof useSnapshotSignatures>
    /** After `usePaste`. */
    selectionEditingPaste: ReturnType<typeof usePaste>
    /** After `useSelectionBar`. */
    selectionEditingSelectionBar: ReturnType<typeof useSelectionBar>
    /** After `usePasteEvents`. */
    selectionEditingPasteEvents: ReturnType<typeof usePasteEvents>
  }
}
