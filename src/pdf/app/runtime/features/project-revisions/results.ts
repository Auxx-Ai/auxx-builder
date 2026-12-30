/**
 * The project-and-revisions feature's results on the PDF app's results board (`../../results.ts`).
 *
 * Each slot is published by the root (`pdf-app.tsx`) right after the hook it is named after. A
 * `read` of a slot during render before its publisher ran in that render gives the previous
 * render's value; read such a slot only at event time.
 */
import type { useProjectCompare } from './use-project-compare'
import type { useProjectRevisions } from './use-project-revisions'
import type { useProjectSet } from './use-project-set'
import type { useProjectSheetsTabs } from './use-project-sheets-tabs'

declare module '../../results' {
  interface PdfAppFeatureResults {
    /** Published by the root after `useProjectCompare`. */
    projectCompare: ReturnType<typeof useProjectCompare>
    /** Published by the root after `useProjectSheetsTabs`. */
    projectSheetsTabs: ReturnType<typeof useProjectSheetsTabs>
    /** Published by the root after `useProjectSet`. */
    projectSet: ReturnType<typeof useProjectSet>
    /** Published by the root after `useProjectRevisions`. */
    projectRevisions: ReturnType<typeof useProjectRevisions>
  }
}
