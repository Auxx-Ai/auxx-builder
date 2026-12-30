/**
 * Takeoff › Detect rooms and walls…: what to find, in plain words, before the run.
 *
 * - **Pages:** this page, the selected pages, every page or those picked (`PdfPagePicker`).
 * - **Find:** Room areas, Doors, Walls and Floor outline as switches, each saying what it gives.
 * - **More options**, closed until one of them is in use: the four other quantities, the condition
 *   each quantity is added to, and the two lengths of the pass (**Close gaps up to**, **Split at
 *   openings up to**, RM3) in the page's units, 4'-0" and 6'-0" by default in imperial documents,
 *   1200 and 1800 mm in metric ones (`lengthInUnits`).
 *
 * The choices are remembered per browser (`./detect-rooms-memory.ts`). Detect hands the request to
 * the app (`onRun`), which runs the pass and opens the review panel.
 */
import { useState } from 'react'
import { Section } from '../../ui/components/section'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import { typeDialogFieldPanel } from '../../ui/field-panel-presets'
import { SwitchField } from '../../ui/mixed-controls'
import { defaultUnitFor, formatDisplayLength } from '../../units/display'
import { parseLength, unitFamily } from '../../units/length'
import { PdfPagePicker } from '../app/page-picker'
import { type PdfPageTarget, resolvePageTarget } from '../commands/page-target'
import type { PdfDocument } from '../model/document'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'
import { zoneLengthPreferences } from '../takeoff/zone-values'
import {
  appDetectRoomsMemory,
  choicesOfTargets,
  type DetectRoomsMemory,
  defaultDetectRoomsChoices,
  lengthInUnits,
  targetsOfChoices,
} from './detect-rooms-memory'
import {
  conditionsFor,
  ROOM_OUTPUT_IDS,
  type RoomOutput,
  type RoomTarget,
  roomOutputInfo,
} from './room-review'

/** What Detect asks the app to run. */
export interface DetectRoomsRequest {
  pageIds: string[]
  outputs: RoomOutput[]
  gapRealMm: number
  maxDoorRealMm: number
  targets: Record<RoomOutput, RoomTarget>
}

export interface DetectRoomsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  document: PdfDocument
  currentPageId: string | null
  selectedPageIds: readonly string[]
  /** Runs the pass: the refusal, or null (the dialog closes). */
  onRun: (request: DetectRoomsRequest) => Promise<string | null>
  memory?: DetectRoomsMemory
}

/** The quantities asked for first; the others are under More options. */
const MAIN_OUTPUTS: readonly RoomOutput[] = ['net', 'doors-count', 'wall-centerline', 'footprint']
const MORE_OUTPUTS = ROOM_OUTPUT_IDS.filter((id) => !MAIN_OUTPUTS.includes(id))
const NEW = '__new'

export function DetectRoomsDialog(props: DetectRoomsDialogProps) {
  return (
    <PdfDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title="Detect rooms and walls"
      description="Finds the rooms, doors and walls on a floor plan. You check the result before anything is added to the takeoff."
      size="md"
    >
      {props.open && <DetectContents {...props} />}
    </PdfDialog>
  )
}

function DetectContents({
  document,
  currentPageId,
  selectedPageIds,
  onOpenChange,
  onRun,
  memory = appDetectRoomsMemory,
}: DetectRoomsDialogProps) {
  const [initial] = useState(() => memory.read())
  const lengthPrefs = zoneLengthPreferences(document, currentPageId ?? document.pages[0]?.id ?? '')
  const unit = defaultUnitFor(lengthPrefs)
  const lengthText = (mm: number) => formatDisplayLength(mm, lengthPrefs)
  const [target, setTarget] = useState<PdfPageTarget>(
    selectedPageIds.length > 1 ? { kind: 'selected' } : { kind: 'this' },
  )
  const [outputs, setOutputs] = useState<ReadonlySet<RoomOutput>>(new Set(initial.outputs))
  const [targets, setTargets] = useState(() => targetsOfChoices(document, initial))
  // The defaults in the document's units: 4'-0" and 6'-0", or 1200 and 1800 mm.
  const units = lengthPrefs.displayUnits
  const imperial = unitFamily(units) === 'imperial'
  const [gapText, setGapText] = useState(() =>
    lengthText(lengthInUnits(initial.gapRealMm, 'gap', imperial)),
  )
  const [splitText, setSplitText] = useState(() =>
    lengthText(lengthInUnits(initial.maxDoorRealMm, 'split', imperial)),
  )
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Open from the start where something in it is not the default.
  const [initiallyMore] = useState(() => {
    const defaults = defaultDetectRoomsChoices()
    const other = (mm: number, kind: 'gap' | 'split', of: number) =>
      Math.abs(lengthInUnits(mm, kind, false) - of) > 0.01
    return (
      initial.outputs.some((id) => MORE_OUTPUTS.includes(id)) ||
      other(initial.gapRealMm, 'gap', defaults.gapRealMm) ||
      other(initial.maxDoorRealMm, 'split', defaults.maxDoorRealMm)
    )
  })
  const toggle = (id: RoomOutput, on: boolean) => {
    const next = new Set(outputs)
    if (on) next.add(id)
    else next.delete(id)
    setOutputs(next)
    setError(null)
    return ''
  }
  const outputSwitch = (id: RoomOutput) => {
    const info = roomOutputInfo(id)
    return (
      <SwitchField
        key={id}
        label={info.title}
        value={outputs.has(id)}
        description={info.hint}
        disabled={busy}
        onCommit={(on) => toggle(id, on)}
      />
    )
  }
  const currentLabel = document.pages.find((page) => page.id === currentPageId)?.label
  const submit = async () => {
    const pages = resolvePageTarget(document, target, {
      currentPageId: currentPageId ?? document.pages[0]?.id ?? '',
      selectedPageIds,
    })
    if (!pages.ok) return setError(pages.error)
    if (!pages.pageIds.length) return setError('Choose the pages to read.')
    if (!outputs.size) return setError('Choose what to find.')
    const gap = parseLength(gapText, unit)
    if (!gap.ok || gap.millimeters < 0) return setError('Close gaps up to: type a length.')
    const split = parseLength(splitText, unit)
    if (!split.ok || split.millimeters < 0)
      return setError('Split at openings up to: type a length.')
    const chosen = ROOM_OUTPUT_IDS.filter((id) => outputs.has(id))
    memory.write({
      outputs: chosen,
      gapRealMm: gap.millimeters,
      maxDoorRealMm: split.millimeters,
      conditions: choicesOfTargets(document, targets),
    })
    setBusy(true)
    const refusal = await onRun({
      pageIds: pages.pageIds,
      outputs: chosen,
      gapRealMm: gap.millimeters,
      maxDoorRealMm: split.millimeters,
      targets,
    })
    setBusy(false)
    if (refusal) return setError(refusal)
    onOpenChange(false)
  }
  return (
    <>
      <PdfDialogBody className="gap-0 p-0">
        <Section title="Pages" collapsible={false}>
          <FieldPanel {...typeDialogFieldPanel}>
            <FieldPanelRow title="Look on">
              <PdfPagePicker
                value={target}
                onChange={(next) => {
                  setTarget(next)
                  setError(null)
                }}
                selectedCount={selectedPageIds.length}
                selectedPageIds={selectedPageIds}
                {...(currentLabel ? { currentLabel } : {})}
                label="Detect on"
                rangeLabel="Pages to detect on"
                disabled={busy}
              />
            </FieldPanelRow>
          </FieldPanel>
        </Section>
        <Section title="Find" collapsible={false}>
          <FieldPanel {...typeDialogFieldPanel}>{MAIN_OUTPUTS.map(outputSwitch)}</FieldPanel>
        </Section>
        <Section title="More options" initialOpen={initiallyMore}>
          <FieldPanel {...typeDialogFieldPanel}>
            {MORE_OUTPUTS.map(outputSwitch)}
            {ROOM_OUTPUT_IDS.filter((id) => outputs.has(id)).map((id) => {
              const info = roomOutputInfo(id)
              const choice = targets[id]
              return (
                <FieldPanelRow key={`to-${id}`} title={`Add ${info.title.toLowerCase()} to`}>
                  <FieldInputAdapter
                    kind="select"
                    aria-label={`Condition of ${info.title}`}
                    value={'conditionId' in choice ? choice.conditionId : NEW}
                    disabled={busy}
                    onValueChange={(value) =>
                      setTargets({
                        ...targets,
                        [id]: value === NEW ? { newName: info.label } : { conditionId: value },
                      })
                    }
                  >
                    <option value={NEW}>
                      New: {'newName' in choice ? choice.newName : info.label}
                    </option>
                    {conditionsFor(document, info.kind).map((type) => (
                      <option key={type.id} value={type.id}>
                        {type.name}
                      </option>
                    ))}
                  </FieldInputAdapter>
                </FieldPanelRow>
              )
            })}
            <FieldPanelRow
              title="Close gaps up to"
              description="Breaks in the walls up to this long are closed. Raise it when rooms run together."
            >
              <FieldInputAdapter
                kind="length"
                aria-label="Close gaps up to"
                value={gapText}
                disabled={busy}
                onChange={(event) => {
                  setGapText(event.target.value)
                  setError(null)
                }}
              />
            </FieldPanelRow>
            <FieldPanelRow
              title="Split at openings up to"
              description="Rooms joined by an opening up to this wide count as two rooms."
            >
              <FieldInputAdapter
                kind="length"
                aria-label="Split at openings up to"
                value={splitText}
                disabled={busy}
                onChange={(event) => {
                  setSplitText(event.target.value)
                  setError(null)
                }}
              />
            </FieldPanelRow>
          </FieldPanel>
        </Section>
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        onCancel={() => onOpenChange(false)}
        submitLabel="Detect"
        busy={busy}
        onSubmit={() => void submit()}
      />
    </>
  )
}
