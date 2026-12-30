/**
 * The PDF's inline rich text editor over a board. `PdfTextToolEditor` is mounted as on a PDF page:
 * it reads the page scene (`usePdfPageScene`, its stack and `pageToStackAffine`) and places its
 * field through the shared `TextEditorFrame`, which projects with a three.js camera. The board
 * draws on a 2D canvas, so while the editor is open a transparent page scene of its own lies over
 * the board: an orthographic canvas that takes no pointer, its camera following the board camera
 * (the same frame: board mm = stack mm, `pan` at the centre, CSS px per mm), with the board's
 * one-page stack (`boardPageStack`) in its page scene context. Nothing is drawn in it; the field is
 * an HTML overlay that takes the pointer and keys.
 */
import { Canvas, useThree } from '@react-three/fiber'
import { LeanDefaults } from '../../scene/lean-defaults'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { useCanvasWindow } from '../../app-windows/canvas-window'
import { useTileWindow } from '../../app-windows/tile-window-context'
import { PdfPageSceneProvider } from '../interaction/page-scene-context'
import type { PdfTextEditRequest } from '../tools/text/shared'
import { PdfTextToolEditor, type PdfTextEditValue } from '../tools/text/text-tool-editor'
import { cssPxPerMm, type PageStack } from '../view/page-layout'
import type { PdfCamera } from '../workspace/contracts'

/** The scene camera's height over the board (its near and far planes enclose the board). */
const CAMERA_Z = 1000

export interface BoardTextEditorProps {
  request: PdfTextEditRequest
  /** The board's camera now. */
  camera: PdfCamera
  /** The board's page as the tools lay it out (`boardPageStack`). */
  stack: PageStack
  onChange(value: PdfTextEditValue): void
  onCommit(value: PdfTextEditValue): void
  onCancel(): void
  /** Takes the focus back to the board when the field closes with the focus in it. */
  onClosed?(): void
}

export function BoardTextEditor(props: BoardTextEditorProps) {
  const { camera } = props
  const latest = useRef(props.onClosed)
  latest.current = props.onClosed
  const tile = useTileWindow()
  const canvasWindow = useCanvasWindow()
  // The field goes with the focus in it (Escape, ⌘/Ctrl Enter): the focus would fall to the page's
  // body and the board's keys (Escape to leave the tool, Delete, the tool keys) would stop.
  useEffect(
    () => () => {
      const win = tile.window
      win.requestAnimationFrame(() => {
        const active = win.document.activeElement
        if (!active || active === win.document.body) latest.current?.()
      })
    },
    [tile],
  )
  return (
    <div className="pointer-events-none absolute inset-0 z-10" data-board-text-editor="">
      <Canvas
        resize={canvasWindow.resize}
        dpr={canvasWindow.dpr}
        orthographic
        flat
        frameloop="demand"
        gl={{ alpha: true, antialias: false }}
        camera={{
          near: 1,
          far: CAMERA_Z * 2,
          position: [camera.pan.x, camera.pan.y, CAMERA_Z],
          // Square to the board: without a rotation the canvas aims its camera at the origin, tilted
          // whenever the board is panned, and the field lands off the text by about the pan.
          rotation: [0, 0, 0],
          zoom: cssPxPerMm(camera.zoom),
        }}
        style={{ pointerEvents: 'none' }}
      >
        <LeanDefaults />
        <BoardTextEditorScene {...props} />
      </Canvas>
    </div>
  )
}

function BoardTextEditorScene(props: BoardTextEditorProps) {
  const { camera: three, gl, size, invalidate } = useThree()
  const { camera } = props
  // The scene's camera follows the board's pans and zooms (the field stays on its text).
  useLayoutEffect(() => {
    const view = three as typeof three & { zoom: number }
    view.position.set(camera.pan.x, camera.pan.y, CAMERA_Z)
    view.zoom = cssPxPerMm(camera.zoom)
    view.updateProjectionMatrix()
    view.updateMatrixWorld()
    invalidate()
  }, [three, camera, size, invalidate])
  return (
    <PdfPageSceneProvider
      canvas={gl.domElement}
      stack={props.stack}
      camera={camera}
      size={size}
      invalidate={invalidate}
    >
      <PdfTextToolEditor
        request={props.request}
        onChange={props.onChange}
        onCommit={props.onCommit}
        onCancel={props.onCancel}
      />
    </PdfPageSceneProvider>
  )
}
