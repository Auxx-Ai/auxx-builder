/**
 * Compare and versions' thin hook: creates `projectCompareFeature` once per runtime, renders its
 * cells, and reads the two module stores it depends on (View › Show changes, the Changes tile
 * header). Called where the root declared `compareRequest`; the returned names are the root's.
 */
import { useEditor } from '../../../../../runtime/react/use-editor'
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import { useShowChangesOn } from '../../../../compare/show-changes-preference'
import { useProjectChangesState } from '../../../project-changes-state'
import type { PdfAppRuntime } from '../../core'
import { type ProjectCompareDeps, projectCompareFeature } from './project-compare'

/** What the root passes; values declared later in the root are getters. */
export type ProjectCompareInput = Omit<ProjectCompareDeps, 'showChanges' | 'projectChanges'>

export function useProjectCompare(runtime: PdfAppRuntime, input: ProjectCompareInput) {
  const showChanges = useShowChangesOn()
  // The Changes tile's header: the clouds show its dropdown's choice, an older issue's only on its
  // own revision.
  const projectChanges = useProjectChangesState()
  const compare = useRuntimeFeature(runtime, projectCompareFeature, {
    get sheetStores() {
      return input.sheetStores
    },
    get session() {
      return input.session
    },
    get activeId() {
      return input.activeId
    },
    get activeDocument() {
      return input.activeDocument
    },
    get files() {
      return input.files
    },
    get revisionOverlayState() {
      return input.revisionOverlayState
    },
    documentSource: () => input.documentSource(),
    formLinkContext: () => input.formLinkContext(),
    showChanges,
    projectChanges,
  })
  return {
    compareRequest: useEditor(compare.compareRequest),
    setCompareRequest: compare.setCompareRequest,
    compareOptions: useEditor(compare.compareOptions),
    setCompareOptions: compare.setCompareOptions,
    compareResults: useEditor(compare.compareResults),
    setCompareResults: compare.setCompareResults,
    compareLayerInclude: useEditor(compare.compareLayerInclude),
    setCompareLayerInclude: compare.setCompareLayerInclude,
    showChanges,
    setShowChanges: compare.setShowChanges,
    projectChanges,
    projectCompareLayerOf: compare.projectCompareLayerOf,
    compareVersions: compare.compareVersions,
    removeCompareResults: compare.removeCompareResults,
    downloadLocalVersion: compare.downloadLocalVersion,
    hasPreviousVersion: compare.hasPreviousVersion,
  }
}
