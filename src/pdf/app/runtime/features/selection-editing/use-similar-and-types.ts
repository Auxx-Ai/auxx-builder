/**
 * Create Similar, the running tool's markup type, the Types dialog and the categories (React
 * side): creates the feature once per runtime, computes the render's `runTypedKind` and keeps the
 * sticky categories hook at its place in the root.
 */
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import { useStickyCategories } from '../../../categories-sidebar'
import type { PdfAppRuntime } from '../../core'
import {
  runTypedKindOf,
  type SimilarAndTypesDeps,
  similarAndTypesFeature,
} from './similar-and-types'

/** What the root passes: its names (`startSignatureRun`, declared later, as a getter). */
export type SimilarAndTypesInput = SimilarAndTypesDeps

export function useSimilarAndTypes(runtime: PdfAppRuntime, input: SimilarAndTypesInput) {
  const api = useRuntimeFeature(runtime, similarAndTypesFeature, input)
  /**
   * The kind the running tool draws when it takes markup types: its bar shows the Type field, whose
   * choice is remembered per kind and document (a Create Similar or Tool Chest run keeps it for the
   * run only) and restarts the tool with the type's style.
   */
  const runTypedKind = runTypedKindOf(input.baseHostedTool)
  // The Categories section: the sticky values, which a running takeoff tool takes through its
  // Categories chip as well.
  const stickyValues = useStickyCategories(input.activeDocument)
  return { ...api, runTypedKind, stickyValues }
}
