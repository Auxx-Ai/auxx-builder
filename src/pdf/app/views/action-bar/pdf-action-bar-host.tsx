/**
 * The PDF action bar: the followed pages tab's, drawn in its tile (the workspace's
 * `renderActions`), or the app frame's without a workspace. Its contexts, the review strips, Detect
 * and Table fill's proposals, then the one bar the first applying entry of `PDF_ACTION_BAR_ENTRIES`
 * draws, in the text editor's format bar slot.
 *
 * Values the results board has a slot for are read from it (every slot is published during the
 * root's render, before this renders); the rest come as props under the root's names.
 */
import type { ComponentProps, ReactNode } from 'react'
import {
  PdfFormProposalStrip,
  type FormDetectScope,
  type useFormProposals,
} from '../../../forms/form-proposals'
import { ActionBarSlotsContext, useActionBarSlots } from '../../../../shell/ui/action-bar-slots'
import { PdfPipetteOriginContext } from '../../../inspector/fields'
import { PdfEditTypeContext, PdfQuickConditionContext } from '../../../inspector/type-picker-field'
import { PdfTextFormatBarOr } from '../../pdf-text-format-bar'
import type { useInspect } from '../../runtime/features/index-takeoff/use-inspect'
import { usePdfAppRuntime } from '../../runtime/react/use-pdf-app'
import { pdfResultsOf } from '../../runtime/results'
import { PdfFieldChipActionsContext } from '../../status-fields'
import { pdfActionBarEntryOf } from './action-bar-entries'
import { PdfTouchSelectionActions } from './pdf-touch-selection'
import { useTouchCalibrate } from './touch-calibrate'
import {
  PDF_ACTION_BAR_ENTRIES,
  type PdfActionBarBarsInput,
  type PdfActionBarBarsProps,
} from './pdf-action-bar-entries'

type ProposalStripProps = ComponentProps<typeof PdfFormProposalStrip>

export interface PdfActionBarHostProps extends PdfActionBarBarsProps {
  inspectTakeoff: ReturnType<typeof useInspect>['inspectTakeoff']
  regionStrip: () => ReactNode
  roomStrip: () => ReactNode
  edgeChipView: ReactNode
  copyReviewStrip: () => ReactNode
  takeoffReviewStrip: () => ReactNode
  formProposals: ReturnType<typeof useFormProposals>
  formDetectScope: FormDetectScope
  setFormDetectScope: (scope: FormDetectScope) => void
  runFormDetect: () => void
  acceptFormProposals: ProposalStripProps['onAccept']
}

export function PdfActionBarHost(props: PdfActionBarHostProps) {
  const results = pdfResultsOf(usePdfAppRuntime())
  const { fieldChipActions, openTypeById, runTypedKind, pickRunMarkupType } = results.read(
    'selectionEditingSimilarAndTypes',
  )
  const { baseHostedTool } = results.read('hostedTool')
  const { activeId } = results.read('activeTab')
  const { activeDocument, activeStore } = results.read('activeTabStatus')
  const { dimensionDocument, simplifyToolOpen } = results.read('selectionEditingSelectionReasons')
  const { painter, matchOptions, setMatchOptions } = results.read('selectionEditingMatchProperties')
  const { scaleListTarget, scaleListFamily, chooseFromScaleList, chooseFoundScale } =
    results.read('scaleCommands')
  const { links } = results.read('appLinks')
  const { withRunningToolKeys, selectionBarCommand, keysOfAction } =
    results.read('pdfSelectionBarActions')
  const selectionBarResult = results.read('selectionEditingSelectionBar')
  const toolRuns = !!props.toolHost.statusRow
  const remove = toolRuns ? null : selectionBarCommand('delete')
  const touchCalibrate = useTouchCalibrate(
    activeDocument,
    {
      selectedIds: props.selected.ids,
      toolKind: toolRuns ? baseHostedTool?.kind : undefined,
      pageId: props.activePresentation?.pageId ?? undefined,
      // Between two drawings: a running one has its own steps to show.
      editable: toolRuns ? !props.toolHost.busy : !!remove && !remove.disabledReason,
    },
    (pageId) => void chooseFoundScale(pageId),
  )
  const input: PdfActionBarBarsInput = {
    ...props,
    activeId,
    activeDocument,
    activeStore,
    sheetStores: results.read('sheetStoresCore').sheetStores,
    frame: results.read('framePreferences').frame,
    dimensionDocument,
    simplifyToolOpen,
    painter,
    matchOptions,
    setMatchOptions,
    runTypedKind,
    pickRunMarkupType,
    editedGroupName: results.read('selectionEditingGroupsImages').editedGroupName,
    scaleListTarget,
    scaleListFamily,
    chooseFromScaleList,
    links,
    actionRuntime: results.read('pdfActions').actionRuntime,
    setBarCategory: selectionBarResult.setBarCategory,
    selectionBar: selectionBarResult.selectionBar,
    selectionBarDrag: selectionBarResult.selectionBarDrag,
    emitSelectionBarField: selectionBarResult.emitSelectionBarField,
    narrowSelection: selectionBarResult.narrowSelection,
    hoverSelectionRow: selectionBarResult.hoverSelectionRow,
    selectionBarArrange: selectionBarResult.selectionBarArrange,
    selectionBarConvert: selectionBarResult.selectionBarConvert,
    selectionBarCombine: selectionBarResult.selectionBarCombine,
    selectionBarSimplify: selectionBarResult.selectionBarSimplify,
    withRunningToolKeys,
    selectionBarCommand,
    keysOfAction,
  }
  const entry = pdfActionBarEntryOf(PDF_ACTION_BAR_ENTRIES, {
    simplifyToolOpen,
    activeId,
    toolStatusRow: props.toolHost.statusRow,
    modifyStatus: props.modifyStatus,
    editedGroupName: input.editedGroupName,
    painterActive: painter.active,
    linkMissing: links.missing,
    selectionBar: input.selectionBar,
    activeDocument,
  })
  const { formRuns, formProposals } = props
  const slots = {
    ...useActionBarSlots(),
    selectionActions: <PdfTouchSelectionActions command={selectionBarCommand} />,
    touchActions: touchCalibrate,
  }
  return (
    <ActionBarSlotsContext value={slots}>
      <PdfFieldChipActionsContext.Provider value={fieldChipActions}>
        {/* Color fields in the bars offer the pipette. */}
        <PdfEditTypeContext.Provider value={openTypeById}>
          <PdfQuickConditionContext.Provider
            value={props.inspectTakeoff.pickerForm(baseHostedTool?.kind)}
          >
            <PdfPipetteOriginContext.Provider value="bar">
              {props.regionStrip()}
              {props.roomStrip()}
              {props.edgeChipView}
              {props.copyReviewStrip()}
              {props.takeoffReviewStrip()}
              {formRuns && formProposals.state.phase.kind !== 'idle' && (
                // Detect and Table fill's proposals (FA30, FA31): above the session's bar.
                <PdfFormProposalStrip
                  state={formProposals.state}
                  {...(formProposals.state.columns
                    ? {}
                    : {
                        scope: props.formDetectScope,
                        onScopeChange: props.setFormDetectScope,
                        onDetect: () => props.runFormDetect(),
                      })}
                  onCancelReading={formProposals.cancel}
                  onSelect={formProposals.select}
                  onDrop={formProposals.drop}
                  onColumnKind={formProposals.setColumnKind}
                  onAccept={props.acceptFormProposals}
                  onClose={formProposals.clear}
                />
              )}
              {/* The open text editor's format bar takes the place; only this slot follows it. */}
              <PdfTextFormatBarOr>{entry ? entry.render(input) : null}</PdfTextFormatBarOr>
            </PdfPipetteOriginContext.Provider>
          </PdfQuickConditionContext.Provider>
        </PdfEditTypeContext.Provider>
      </PdfFieldChipActionsContext.Provider>
    </ActionBarSlotsContext>
  )
}
