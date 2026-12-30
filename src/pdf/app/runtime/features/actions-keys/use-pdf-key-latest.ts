/**
 * The keys' latest render: the action state and runtime, the sketch session's Undo, Redo and
 * Delete, and Delete of a lone scale region, as the key callbacks read them. Moved from
 * `pdf-app.tsx` as it was.
 */
import { deleteCalibrationsMutation } from '../../../../commands/calibrations'
import type { PdfRunCommand } from '../../../../inspector/run-command'
import type { PdfSelectionContent } from '../../../../interaction/selection'
import { SKETCH_COMMAND_FIELD } from '../../../../measure/sketch'
import type { PdfToolHost } from '../../../../tools/host/use-pdf-tool-host'
import type { PdfActionRuntime, PdfActionState } from '../../../actions'
import { typed } from '../../../app-helpers'
import { type Dispatch, type SetStateAction, useRef } from 'react'

/** What it reads of the root's render, by the root's names. */
export interface PdfKeyLatestInput {
  setSelectedRegionId: Dispatch<SetStateAction<string | null>>
  selected: PdfSelectionContent
  runCommand: PdfRunCommand
  toolHost: PdfToolHost
  sketchRuns: boolean
  sessionHistory: boolean
  refused: (refusal: string | null) => void
  selectedRegion: string | null
  actionState: PdfActionState
  actionRuntime: PdfActionRuntime
}

export function usePdfKeyLatest(input: PdfKeyLatestInput) {
  const {
    setSelectedRegionId,
    selected,
    runCommand,
    toolHost,
    sketchRuns,
    sessionHistory,
    refused,
    selectedRegion,
    actionState,
    actionRuntime,
  } = input
  const latest = useRef<{
    actionState: PdfActionState
    actionRuntime: PdfActionRuntime
    sketchCommand: ((id: string) => boolean) | null
    regionDelete: (() => void) | null
  }>({ actionState, actionRuntime, sketchCommand: null, regionDelete: null })
  const sketchCommand = sketchRuns
    ? (id: string) => {
        const value = id === 'undo' ? 'undo' : id === 'redo' ? 'redo' : 'delete'
        // An empty new session leaves Undo and Redo to the document (`sessionHistory`).
        if (value !== 'delete' && !sessionHistory) return false
        toolHost.send(typed(SKETCH_COMMAND_FIELD, value))
        return true
      }
    : null
  // Delete with only a scale region selected deletes the region (undoable).
  const regionDelete =
    selectedRegion && !selected.ids.length && !toolHost.toolId
      ? () => {
          refused(runCommand(deleteCalibrationsMutation([selectedRegion])))
          setSelectedRegionId(null)
        }
      : null
  latest.current = { actionState, actionRuntime, sketchCommand, regionDelete }
  return { latest, sketchCommand }
}
