/**
 * Markups, links, levels and measure. Contributed to the PDF action runtime (`./contributions.ts`),
 * moved from `pdf-app.tsx`'s `actionRuntime` literal as it was.
 */
import { SKETCH_DIMENSION_TOOL } from '../../../../../editor/sketch/dimension-tool'
import { alignCommandMutation } from '../../../../commands/align'
import { arrangeMarkupsMutation } from '../../../../commands/arrange'
import { setGuideLinesLockedMutation } from '../../../../commands/guide-lines'
import { valueOnlyLabelMutation } from '../../../../commands/label'
import { resetLabelPositionMutation } from '../../../../commands/label-position'
import { resetMarkupsToTypeMutation } from '../../../../commands/markup-types'
import { updateMarkupsMutation } from '../../../../commands/markups'
import { resetMeasurementsToTypeMutation } from '../../../../commands/measurement-types'
import {
  editMarkupGroup,
  finishMarkupGroupEdit,
  groupSelectedMarkups,
  ungroupSelectedMarkups,
} from '../../../../edit'
import { markupTypeFieldStates } from '../../../../markup-types/fields'
import { makeMarkupTypeFromSelection } from '../../../../markup-types/type-section'
import { isMeasurementMarkup } from '../../../../measure/scale'
import { isTypedMarkupKind } from '../../../../model/markup-type'
import { pdfAuthorStore } from '../../../../settings'
import { PDF_FILL_AREA_TOOL_ID } from '../../../../tools/fill'
import type { PdfMeasureToolId } from '../../../actions'
import { toggleInSet } from '../../../app-helpers'
import { sketchModeEvent } from '../../../sketch-routing'
import type { PdfActionRuntimeDeps } from './action-deps'
import { contributeActions, type PdfActionContribution } from './contributions'

export function pdfMarkupActions(deps: PdfActionRuntimeDeps): PdfActionContribution[] {
  const {
    operations,
    frame,
    updateFrame,
    setStatusesOpen,
    setBatchLinkOpen,
    setScalesOpen,
    setTypesDialog,
    setValuesHiddenIn,
    setEdgeTagsShownIn,
    activeId,
    activePresentationId,
    selection,
    activeDocument,
    runCommand,
    toolHost,
    sketchRuns,
    editInput,
    refused,
    startTool,
    startHostedTool,
    selectedMarkupList,
    selectedGuides,
    openTypes,
    openSnapshotColors,
    copySelectionAsImage,
    runImageCommand,
    setScaleForPages,
    copyScaleFrom,
    detectScales,
    links,
    levels,
    startFillArea,
  } = deps
  return [
    contributeActions('markups', {
      statuses: () => setStatusesOpen(true),
      author: () => pdfAuthorStore().openSettings(),
      toggleList: () => operations.toggleMarkupsList(),
      group: () => {
        const input = editInput()
        if (input) refused(groupSelectedMarkups(input))
      },
      ungroup: () => {
        const input = editInput()
        if (input) refused(ungroupSelectedMarkups(input))
      },
      editGroup: () => {
        const input = editInput()
        if (input) refused(editMarkupGroup(input))
      },
      finishGroupEdit: () => {
        if (selection) refused(finishMarkupGroupEdit({ selection }))
      },
      lock: (locked) => {
        const ids = selectedMarkupList().map((markup) => markup.id)
        const guideIds = selectedGuides.map((line) => line.id)
        // Selected guide lines lock with the markups, in one step (RG12).
        if (ids.length || guideIds.length)
          refused(
            runCommand((candidate, base) => {
              if (ids.length) updateMarkupsMutation(ids, { locked })(candidate, base)
              if (guideIds.length) setGuideLinesLockedMutation(guideIds, locked)(candidate, base)
            }),
          )
      },
      image: (command) => void runImageCommand(command),
      copyImage: () => void copySelectionAsImage(),
      snapshotColors: openSnapshotColors,
      arrange: (command) => {
        const ids = selectedMarkupList().map((markup) => markup.id)
        if (ids.length) refused(runCommand(arrangeMarkupsMutation(ids, command)))
      },
      align: (command) => {
        const ids = selectedMarkupList().map((markup) => markup.id)
        if (ids.length) refused(runCommand(alignCommandMutation(ids, command)))
      },
      properties: () => updateFrame({ rightOpen: true }),
      types: () => {
        const [first] = selectedMarkupList()
        setTypesDialog(
          first && isTypedMarkupKind(first.kind)
            ? { kind: first.kind, ...(first.markupTypeId ? { typeId: first.markupTypeId } : {}) }
            : { group: 'markups' },
        )
      },
      valueOnlyLabel: () => {
        const ids = selectedMarkupList().map((markup) => markup.id)
        if (ids.length) refused(runCommand(valueOnlyLabelMutation(ids)))
      },
      resetLabelPosition: () => {
        const ids = selectedMarkupList()
          .filter((markup) => markup.labelOffset)
          .map((markup) => markup.id)
        if (ids.length) refused(runCommand(resetLabelPositionMutation(ids)))
      },
      makeType: () => {
        const states = activeDocument && markupTypeFieldStates(activeDocument, selectedMarkupList())
        if (!activeDocument || !states) return
        const made = makeMarkupTypeFromSelection(activeDocument, states, runCommand)
        if (made.refusal) refused(made.refusal)
        else if (made.typeId) setTypesDialog({ kind: states.kind, typeId: made.typeId })
      },
    }),
    contributeActions('links', {
      tool: () => startHostedTool(links.tool),
      editLink: () => {
        const [first] = selectedMarkupList()
        if (activeId && first) links.editLink(activeId, first.id)
      },
      follow: () => {
        const [first] = selectedMarkupList()
        if (activeId && first) links.follow(activeId, first.id)
      },
      copyTarget: () => {
        const [first] = selectedMarkupList()
        if (activeId && first) links.copyTarget(activeId, first.id)
      },
      back: links.back,
      batchLink: () => setBatchLinkOpen(true),
    }),
    contributeActions('levels', { step: levels.step }),
    contributeActions('measure', {
      tool: (id: PdfMeasureToolId) => {
        // `DI` (key, menu or command search) in a sketch session is the session's Dimension tool
        // in its current kind, not the markup tool that would end the session (K4).
        if (sketchRuns && id === 'pdf-measure')
          toolHost.send(sketchModeEvent(SKETCH_DIMENSION_TOOL))
        else if (id === PDF_FILL_AREA_TOOL_ID) startFillArea()
        else startTool(id)
      },
      scales: () => setScalesOpen(true),
      detectScales: () => detectScales(),
      setScaleForPages: () => setScaleForPages(),
      copyScaleFrom: () => copyScaleFrom(),
      types: openTypes,
      resetToType: () => {
        const typedIds = selectedMarkupList()
          .filter((markup) => !!markup.ownStyle?.length)
          .map((markup) => markup.id)
        if (typedIds.length) refused(runCommand(resetMarkupsToTypeMutation(typedIds, 'all')))
        const ids = selectedMarkupList()
          .filter(isMeasurementMarkup)
          .map((markup) => markup.id)
        if (ids.length) refused(runCommand(resetMeasurementsToTypeMutation(ids, 'all')))
      },
      toggleScaleRegions: () => updateFrame({ showScaleRegions: !frame.showScaleRegions }),
      toggleHideValues: () => {
        const id = activePresentationId
        if (!id) return
        setValuesHiddenIn((current) => toggleInSet(current, id))
      },
      toggleEdgeTags: () => {
        const id = activePresentationId
        if (!id) return
        setEdgeTagsShownIn((current) => toggleInSet(current, id))
      },
    }),
  ]
}
