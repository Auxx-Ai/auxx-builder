/** Edit sketch's markup for the Takeoff in 3D tile, at pointer rest (`./preview-store`). */
import { useEffect } from 'react'
import { type EditSketchState, editSketchShownMarkup } from '../measure/sketch/edit-sketch-tool'
import { clearTakeoff3dPreview, restTakeoff3dPreview } from './preview-store'

/** `state`: the running Edit sketch's, null while it does not run. */
export function useEditSketchTakeoff3dPreview(state: EditSketchState | null): void {
  useEffect(() => {
    if (!state) return
    restTakeoff3dPreview(() => {
      const markup = editSketchShownMarkup(state)
      return markup ? [markup] : null
    })
  }, [state])
  const runs = !!state
  useEffect(() => (runs ? clearTakeoff3dPreview : undefined), [runs])
}
