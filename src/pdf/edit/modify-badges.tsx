/**
 * The canvas badges of a whole-markup Move, Copy or Array, over the page view's canvas beside it
 * (`PdfToolBadges`, positioned from the scene a `PdfFormSceneBridge` hands it and the live camera).
 * A digit or point typed on the canvas opens the distance, as in Edit sketch; only those characters
 * are taken, and only from the base point on. Tab comes from the overlay
 * (`PdfMarkupModifyOverlay`), which also steps the snaps with it.
 */
import { useMemo, useSyncExternalStore } from 'react'
import type { ToolTyping } from '../../shell/tools/hosted-tool-traits'
import type { MeasurementContext } from '../../ui/measurement-field'
import type { PdfFormSceneStore } from '../forms/form-layer'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfSelectionStore } from '../interaction/selection'
import type { PdfDocument } from '../model/document'
import type { PdfToolEvent } from '../tools/common'
import { PdfToolBadges } from '../tools/host/pdf-tool-badges'
import { usePdfToolCanvasKeys } from '../tools/host/use-pdf-tool-canvas-keys'
import { cssPxPerMm } from '../view/page-layout'
import { usePdfLiveCamera } from '../workspace/camera-store'
import type { PdfPresentation } from '../workspace/contracts'
import { type PdfModifyHost, type PdfModifyStore, usePdfModifyState } from './modify-store'
import { applyMarkupMoveBadgeInput, markupMoveBadges } from './move-badges'

const TYPES_DIGITS: ToolTyping = { to: 'badge', chars: 'digits' }

export function PdfMarkupModifyBadges(props: {
  store: PdfModifyStore
  selection: PdfSelectionStore
  run: PdfRunCommand
  document: PdfDocument
  hiddenLayerIds?: ReadonlySet<string>
  presentation: PdfPresentation
  /** The scene, from a `PdfFormSceneBridge` mounted while the badges show. */
  scene: PdfFormSceneStore
  measurement: MeasurementContext
}) {
  const { store, selection, run, document, hiddenLayerIds, presentation } = props
  const { session } = usePdfModifyState(store)
  const scene = useSyncExternalStore(props.scene.subscribe, props.scene.get, props.scene.get)
  const camera = usePdfLiveCamera(presentation.id, presentation.camera)
  const mmPerPixel = 1 / cssPxPerMm(camera.zoom)
  const preview = useMemo(
    () => markupMoveBadges(session, document, mmPerPixel),
    [session, document, mmPerPixel],
  )
  const send = (event: PdfToolEvent) => {
    if (event.type !== 'typed') return
    const host: PdfModifyHost = {
      store,
      selection,
      run,
      context: () => ({
        document,
        ids: selection.get().ids,
        ...(hiddenLayerIds ? { hiddenLayerIds } : {}),
      }),
    }
    applyMarkupMoveBadgeInput(host, event.input)
  }
  usePdfToolCanvasKeys({
    canvas: scene?.canvas ?? null,
    typing: preview ? TYPES_DIGITS : null,
    space: false,
    send,
  })
  if (!scene || !preview) return null
  return (
    <PdfToolBadges
      preview={preview}
      stack={scene.stack}
      camera={camera}
      viewport={scene.size}
      canvas={scene.canvas}
      context={props.measurement}
      document={document}
      canvasTab={false}
      send={send}
    />
  )
}
