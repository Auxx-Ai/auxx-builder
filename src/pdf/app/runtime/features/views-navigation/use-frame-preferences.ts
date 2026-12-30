/**
 * The PDF app's frame preference (moved from `pdf-app.tsx`): the stored frame, the units the
 * preference and the project give it, the version 2 dock migration and `updateFrame`. Called where
 * the root declared `storedFrame`, with the effects in their order there.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { browserStorage } from '../../../../../shell/preference-values'
import { panelsAtStart, panelsToSave, withPanels } from '../../../../../ui/lib/device-panels'
import { usePreference } from '../../../../../shell/preferences/hooks'
import type { PdfWorkspace } from '../../../../workspace/state'
import type { PdfWorkspaceOperations } from '../../../../workspace/use-pdf-workspace'
import type { PdfDisplayUnits } from '../../../format'
import {
  markupsListDockWasOpen,
  type PdfAppFramePreferences,
  pdfAppFramePreferences,
  readPdfFramePreferences,
  writePdfFrameFields,
} from '../../../preferences'

export interface FramePreferencesInput {
  workspace: PdfWorkspace | null
  operations: PdfWorkspaceOperations
}

export function usePdfFramePreferences({ workspace, operations }: FramePreferencesInput) {
  // The frame preference but the sidebar sections' fields, which their store owns and writes (panel
  // state plan): each writer writes only its own fields over the stored value.
  const [savedFrame] = useState<PdfAppFramePreferences>(() =>
    pdfAppFramePreferences(readPdfFramePreferences(browserStorage())),
  )
  // A phone or a tablet starts with the page in view (`device-panels.ts`), which is not saved.
  const [storedFrame, setFrame] = useState(() => panelsAtStart(savedFrame))
  const savedPanels = useRef(panelsToSave(savedFrame, {}))
  // The units are a preference (`units.pdfLengths`): one changed in Preferences, another tab or
  // another device reaches the frame before its next write.
  const preferredUnits = usePreference('units.pdfLengths', 'pdf')
  useEffect(
    () =>
      setFrame((current) =>
        current.units === preferredUnits ? current : { ...current, units: preferredUnits },
      ),
    [preferredUnits],
  )
  // BA11: inside a project the frame's units are the project's (set below once the project shown
  // is read); the per-browser preference is only for a PDF in no project.
  const [projectFrameUnits, setProjectFrameUnits] = useState<PdfDisplayUnits | null>(null)
  const frame = useMemo(
    () =>
      projectFrameUnits && projectFrameUnits !== storedFrame.units
        ? { ...storedFrame, units: projectFrameUnits }
        : storedFrame,
    [storedFrame, projectFrameUnits],
  )
  // A version 2 frame preference with the Markups List dock open opens the list in the bottom
  // strip once (L7); read before the preference is first written back as version 3.
  const [dockWasOpen] = useState(() => ({
    current: markupsListDockWasOpen(browserStorage()),
  }))
  useEffect(
    () => writePdfFrameFields(browserStorage(), { ...storedFrame, ...savedPanels.current }),
    [storedFrame],
  )
  const followedPresentationId = workspace?.followedPresentationId ?? null
  useEffect(() => {
    if (!dockWasOpen.current || !followedPresentationId) return
    dockWasOpen.current = false
    operations.openMarkupsList()
  }, [dockWasOpen, followedPresentationId, operations])
  const updateFrame = useCallback((patch: Partial<PdfAppFramePreferences>) => {
    savedPanels.current = panelsToSave(savedPanels.current, patch)
    setFrame((current) => withPanels(current, patch))
  }, [])
  return { frame, setProjectFrameUnits, followedPresentationId, updateFrame }
}
