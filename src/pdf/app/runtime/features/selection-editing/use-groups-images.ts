/**
 * Groups and images' React side: the image codec, the Colors… and Recent images state the root
 * renders with, the recent images list and the stored-file readers, in the root's hook order.
 */
import { useCallback, useMemo } from 'react'
import type { Platform } from '../../../../../platform/platform'
import { useEditor } from '../../../../../runtime/react/use-editor'
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import { documentImages, imageCommandReasons } from '../../../../commands/image'
import type { PdfSelectionContent } from '../../../../interaction/selection'
import { colorableSnapshots } from '../../../../snapshot-colors/commands'
import { browserImageCodec } from '../../../../tools/image'
import type { PdfAppRuntime } from '../../core'
import {
  type GroupsImagesDeps,
  groupReasonsOf,
  groupsImagesFeature,
  pageFileDropOf,
} from './groups-images'

/** What the root passes (the image codec is the hook's own). */
export interface GroupsImagesInput extends Omit<GroupsImagesDeps, 'imageCodec' | 'selected'> {
  selected: Pick<PdfSelectionContent, 'ids' | 'editGroupId'>
  imports: Platform['imports']
}

export function useGroupsImages(runtime: PdfAppRuntime, input: GroupsImagesInput) {
  const { activeDocument, selected, session, sheetStores, activeId, imports } = input
  const groups = groupReasonsOf(activeDocument, selected)
  const imageCodec = useMemo(() => browserImageCodec(imports), [imports])
  // The input is not copied (a getter-backed field would be read during render): the codec is
  // layered over it.
  const deps: GroupsImagesDeps = Object.create(input, { imageCodec: { value: imageCodec } })
  const api = useRuntimeFeature(runtime, groupsImagesFeature, deps)
  const colorsDialog = useEditor(api.colorsDialog)
  const colorsDialogSnapshots = colorsDialog ? colorableSnapshots(colorsDialog.markups) : []
  const recentImagesOpen = useEditor(api.recentImagesOpen)
  const recentImages = useMemo(
    () => (activeDocument ? documentImages(activeDocument) : []),
    [activeDocument],
  )
  const imageReasons = imageCommandReasons(activeDocument, selected.ids)
  const recentImageBytes = useCallback(
    async (assetId: string) => (await session?.assetBytes(assetId)) ?? null,
    [session],
  )
  /** The size of an image's stored file (the Inspector's File row); stable, so it is read once. */
  const imageByteLength = useCallback(
    async (assetId: string) => (await session?.assetBytes(assetId))?.byteLength ?? null,
    [session],
  )
  return {
    ...groups,
    imageCodec,
    storeImages: api.storeImages,
    pickImages: api.pickImages,
    colorsDialog,
    setColorsDialog: api.setColorsDialog,
    openSnapshotColors: api.openSnapshotColors,
    colorsDialogSnapshots,
    recentImagesOpen,
    setRecentImagesOpen: api.setRecentImagesOpen,
    recentImages,
    placeDocumentImage: api.placeDocumentImage,
    copySelectionAsImage: api.copySelectionAsImage,
    confirmImagePages: api.confirmImagePages,
    pickStampFile: api.pickStampFile,
    placeImageFiles: api.placeImageFiles,
    imageReasons,
    recentImageBytes,
    imageByteLength,
    runImageCommand: api.runImageCommand,
    pageFileDrop: pageFileDropOf(
      activeId,
      api.dropOnPage,
      activeId ? sheetStores.storeFor?.(activeId)?.capabilities.insertPages !== false : false,
    ),
    cancelImagePages: api.cancelImagePages,
  }
}
