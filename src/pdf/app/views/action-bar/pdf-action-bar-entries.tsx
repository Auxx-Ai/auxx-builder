/**
 * The PDF action bar's bars: one render per entry of `PDF_ACTION_BAR_GATES`, in that order. Each
 * render is called as a function (not mounted as a component), so the tree is the one the root's
 * ternary drew. The `!`s are what the ternary's branches had narrowed: an entry renders only when
 * its `applies` holds.
 */
import type { ComponentProps, ReactNode } from 'react'
import { EditorActionStatus } from '../../../../shell/ui/editor-action-status'
import { StatusFields } from '../../../../shell/ui/tool-status-bar'
import { removeSavedScalesMutation } from '../../../commands/saved-scales'
import type { PdfRunCommand } from '../../../inspector/run-command'
import { formatPainterPrompt, pdfFormatPainter } from '../../../edit'
import { PdfLinkMissingStatus } from '../../../links/use-pdf-links'
import { LABEL_TEXT_BAR_FIELD, labelFontBarPatch } from '../../../markup-types/label-font-fields'
import type { PdfRunLabelText } from '../../../markup-types/tool-label'
import { MARKUP_TOOL_TYPE_FIELD, withMarkupToolFields } from '../../../markup-types/tool-type'
import { pdfScaleList } from '../../../measure/scale-list'
import { type PdfLabelFontPatch, takesLabelFont } from '../../../model/label-font'
import type { PdfMarkupKind } from '../../../model/markup'
import { MARKUP_TYPE_RESET_FIELD } from '../../../selection-bar/resolve'
import { matchOptionsRow, matchOptionsWith, translateMatchField } from '../../../selection-bar'
import type { usePdfToolHost } from '../../../tools/host'
import {
  CountFromLegendBarButton,
  type useCountFromLegend,
} from '../../../visual-search/use-count-from-legend'
import type { PdfToolId } from '../../actions'
import { typed } from '../../app-helpers'
import type { formSessionWiring } from '../../form-session-wiring'
import { statusScaleText } from '../../measure-wiring'
import { PageScaleSuggestions } from '../../page-scale-suggestions'
import { PdfScaleListField } from '../../pdf-scale-list-field'
import { PdfToolBar } from '../../pdf-tool-bar'
import type { PdfAppFeatureResults } from '../../runtime/results'
import { PdfSimplifyToolBarHost } from '../../simplify-tool-bar'
import { sketchSimplifyEvent } from '../../sketch-routing'
import { renderPdfStatusField } from '../../status-fields'
import { translatePdfStatusField } from '../../status-entries'
import { TAKEOFF_FOCUS_FIELD, withTakeoffFocusField } from '../../takeoff-focus'
import type { usePdfSelectionContent } from '../../../interaction/selection'
import type { usePdfWorkspace } from '../../../workspace/use-pdf-workspace'
import { PdfModifyStatusBar, type PdfModifyStatusBarProps } from '../pdf-modify-status-bar'
import { PdfSelectionStatusBar } from '../pdf-selection-status-bar'
import {
  PDF_ACTION_BAR_GATES,
  type PdfActionBarEntryId,
  type PdfActionBarGate,
} from './action-bar-entries'

type ToolBarProps = ComponentProps<typeof PdfToolBar>
type MarkupToolFieldsArgs = Parameters<typeof withMarkupToolFields>

/** What the bars read that the root passes (the results board has no slot for them). */
export interface PdfActionBarBarsProps {
  selected: ReturnType<typeof usePdfSelectionContent>
  menuSketch: ComponentProps<typeof PdfSimplifyToolBarHost>['sketch']
  runCommand: PdfRunCommand
  toolHost: ReturnType<typeof usePdfToolHost<unknown>>
  focusRunConditionId: string | null
  takeoffFocus: boolean
  setTakeoffFocus: (value: boolean) => void
  runMarkupTypeId: (kind: PdfMarkupKind) => MarkupToolFieldsArgs[3]
  toolLabelField: MarkupToolFieldsArgs[4]
  setRunLabelText: (value: PdfRunLabelText) => void
  tool: PdfToolId
  setRunLabelFont: (value: null) => void
  setToolLabelFont: (kind: PdfMarkupKind, patch: PdfLabelFontPatch) => void
  formRuns: boolean
  formWiring: ReturnType<typeof formSessionWiring>
  runToolBarCommand: ToolBarProps['run']
  calibrateRuns: boolean
  visualSearchRuns: boolean
  refused: (refusal: string | null) => void
  countFromLegend: ReturnType<typeof useCountFromLegend>
  modifyStatus: PdfModifyStatusBarProps['modifyStatus'] | null
  modifyState: PdfModifyStatusBarProps['modifyState']
  modifyStore: PdfModifyStatusBarProps['modifyStore']
  modifyModeHandlers: PdfModifyStatusBarProps['modifyModeHandlers']
  modifyHost: PdfModifyStatusBarProps['modifyHost']
  activePresentation:
    | NonNullable<ReturnType<typeof usePdfWorkspace>['state']>['presentations'][string]
    | null
}

type Results = PdfAppFeatureResults

/** The bars' input: the root's props and the results board's slots, under the root's names. */
export interface PdfActionBarBarsInput
  extends PdfActionBarBarsProps,
    Pick<Results['activeTab'], 'activeId'>,
    Pick<Results['activeTabStatus'], 'activeDocument' | 'activeStore'>,
    Pick<Results['sheetStoresCore'], 'sheetStores'>,
    Pick<Results['framePreferences'], 'frame'>,
    Pick<Results['selectionEditingSelectionReasons'], 'dimensionDocument' | 'simplifyToolOpen'>,
    Pick<
      Results['selectionEditingMatchProperties'],
      'painter' | 'matchOptions' | 'setMatchOptions'
    >,
    Pick<Results['selectionEditingSimilarAndTypes'], 'runTypedKind' | 'pickRunMarkupType'>,
    Pick<Results['selectionEditingGroupsImages'], 'editedGroupName'>,
    Pick<Results['scaleCommands'], 'scaleListTarget' | 'scaleListFamily' | 'chooseFromScaleList'>,
    Pick<Results['appLinks'], 'links'>,
    Pick<Results['pdfActions'], 'actionRuntime'>,
    Pick<
      Results['selectionEditingSelectionBar'],
      | 'setBarCategory'
      | 'selectionBar'
      | 'selectionBarDrag'
      | 'emitSelectionBarField'
      | 'narrowSelection'
      | 'hoverSelectionRow'
      | 'selectionBarArrange'
      | 'selectionBarConvert'
      | 'selectionBarCombine'
      | 'selectionBarSimplify'
    >,
    Pick<
      Results['pdfSelectionBarActions'],
      'withRunningToolKeys' | 'selectionBarCommand' | 'keysOfAction'
    > {}

export interface PdfActionBarEntry extends PdfActionBarGate<PdfActionBarEntryId> {
  render: (input: PdfActionBarBarsInput) => ReactNode
}

const renders: Record<PdfActionBarEntryId, PdfActionBarEntry['render']> = {
  simplify: (input) => (
    <PdfSimplifyToolBarHost
      open={input.simplifyToolOpen!}
      document={input.dimensionDocument ?? undefined}
      selectedIds={input.selected.ids}
      sketch={input.menuSketch}
      paperUnits={input.frame.units}
      run={(mutation) => input.runCommand(mutation)}
      undo={() => input.sheetStores.undo(input.activeId!)}
      sendSession={(value) => input.toolHost.send(sketchSimplifyEvent(value))}
    />
  ),
  tool: (input) => {
    const {
      toolHost,
      runTypedKind,
      activeDocument,
      tool,
      formRuns,
      formWiring,
      calibrateRuns,
      visualSearchRuns,
    } = input
    const statusRow = toolHost.statusRow!
    return (
      <PdfToolBar
        row={input.withRunningToolKeys(
          // Focus while active: the switch beside the condition's Type field.
          input.focusRunConditionId
            ? withTakeoffFocusField(statusRow, input.takeoffFocus)
            : runTypedKind && activeDocument
              ? withMarkupToolFields(
                  statusRow,
                  activeDocument,
                  runTypedKind,
                  input.runMarkupTypeId(runTypedKind),
                  input.toolLabelField,
                )
              : statusRow,
        )}
        emit={(field, value) => {
          const name = 'field' in field ? field.field : null
          if (name === TAKEOFF_FOCUS_FIELD) return input.setTakeoffFocus(value === true)
          if (name === MARKUP_TOOL_TYPE_FIELD) return input.pickRunMarkupType(value)
          const labelled = !!runTypedKind && takesLabelFont(runTypedKind)
          if (name === LABEL_TEXT_BAR_FIELD && labelled)
            return input.setRunLabelText({ tool, text: String(value) })
          // The Label popover's Reset to type, of both parts where both are the run's own:
          // the run's text and font follow the picked type again.
          const resets =
            name === MARKUP_TYPE_RESET_FIELD && labelled ? String(value).split(',') : []
          if (resets.includes('labelText')) input.setRunLabelText({ tool, text: '' })
          if (resets.includes('labelFont')) input.setRunLabelFont(null)
          if (resets.length) return
          const labelFont = labelled ? labelFontBarPatch(name, value) : null
          if (labelFont) return input.setToolLabelFont(runTypedKind!, labelFont)
          // Edit form's bar: a Name of another kind and a regrouping ask first (FA20, FA32).
          if (formRuns && name && formWiring.barField(name, value)) return
          toolHost.send(typed(name, value))
        }}
        run={input.runToolBarCommand}
        renderField={renderPdfStatusField}
        translateField={translatePdfStatusField}
        extra={
          calibrateRuns && activeDocument ? (
            <PageScaleSuggestions>
              {(suggestionsFor) => (
                <PdfScaleListField
                  sections={(() => {
                    const target = input.scaleListTarget()
                    return pdfScaleList(
                      activeDocument,
                      target ? suggestionsFor(target.pageId) : [],
                      input.scaleListFamily,
                    )
                  })()}
                  current={statusScaleText(activeDocument, input.scaleListTarget()) ?? ''}
                  onChoose={input.chooseFromScaleList}
                  onRemoveSaved={(id) => {
                    const refusal = input.runCommand(removeSavedScalesMutation([id]))
                    if (refusal) input.refused(refusal)
                  }}
                />
              )}
            </PageScaleSuggestions>
          ) : undefined
        }
        command={
          visualSearchRuns ? (
            // Count from legend: the legends of the PDF in front.
            <CountFromLegendBarButton
              document={activeDocument ?? null}
              store={input.activeStore}
              onOpen={input.countFromLegend.open}
            />
          ) : undefined
        }
      />
    )
  },
  modify: (input) => (
    <PdfModifyStatusBar
      modifyStatus={input.modifyStatus!}
      modifyState={input.modifyState}
      modifyStore={input.modifyStore}
      modifyModeHandlers={input.modifyModeHandlers}
      modifyHost={input.modifyHost}
      activeDocument={input.activeDocument}
      pageId={input.activePresentation?.pageId}
      units={input.frame.units}
    />
  ),
  'edit-group': (input) => (
    <PdfSelectionStatusBar
      bar={input.selectionBar}
      command={input.selectionBarCommand}
      actionKeys={input.keysOfAction}
      arrange={input.selectionBarArrange}
      convert={input.selectionBarConvert}
      combine={input.selectionBarCombine}
      simplify={input.selectionBarSimplify}
      renderField={renderPdfStatusField}
      emit={input.emitSelectionBarField}
      onCategory={input.setBarCategory}
      onNarrow={input.narrowSelection}
      onHover={input.hoverSelectionRow}
      selectedIds={input.selected.ids}
      editGroup={{
        name: input.editedGroupName!,
        finish: () => input.actionRuntime.markups.finishGroupEdit(),
      }}
    />
  ),
  'match-properties': ({ painter, matchOptions, setMatchOptions }) => (
    <EditorActionStatus
      aria-label="Match properties"
      className="pdf-format-painter-status"
      title="Match properties"
      description={formatPainterPrompt(painter)}
      options={
        <StatusFields
          row={matchOptionsRow(matchOptions, painter.sample?.fields ?? null)}
          renderField={renderPdfStatusField}
          translateField={translateMatchField}
          emit={(field, value) => {
            if (field.kind === 'switch' || field.kind === 'match-fields')
              setMatchOptions((options) => matchOptionsWith(options, field.field, value === true))
          }}
        />
      }
      cancel={{
        label: 'End match properties',
        text: 'End',
        onClick: () => pdfFormatPainter().end(),
      }}
    />
  ),
  'link-missing': ({ links }) => (
    <PdfLinkMissingStatus
      missing={links.missing!}
      onLocate={links.locate}
      onDismiss={links.dismissMissing}
    />
  ),
  selection: (input) => (
    <PdfSelectionStatusBar
      bar={input.selectionBar}
      drag={input.selectionBarDrag}
      command={input.selectionBarCommand}
      actionKeys={input.keysOfAction}
      arrange={input.selectionBarArrange}
      convert={input.selectionBarConvert}
      combine={input.selectionBarCombine}
      simplify={input.selectionBarSimplify}
      renderField={renderPdfStatusField}
      emit={input.emitSelectionBarField}
      onCategory={input.setBarCategory}
      onNarrow={input.narrowSelection}
      onHover={input.hoverSelectionRow}
      selectedIds={input.selected.ids}
    />
  ),
}

/** The bars in the order they take precedence (`PDF_ACTION_BAR_GATES`), each with its render. */
export const PDF_ACTION_BAR_ENTRIES: readonly PdfActionBarEntry[] = PDF_ACTION_BAR_GATES.map(
  (gate) => ({ ...gate, render: renders[gate.id] }),
)
