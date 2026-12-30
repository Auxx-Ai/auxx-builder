/**
 * Create Similar, the running tool's markup type and the Types dialog, and the categories the
 * takeoff tools' chips take (pdf-app-split.md wave 2; moved out of `pdf-app.tsx`).
 *
 * - Create Similar (`createSimilar`, `startSimilarRun`) starts the tool of the selected markup's
 *   kind or type; a placed signature starts the Signature tool with its art.
 * - The running tool's Type field (`pickRunMarkupType`) remembers the type per kind and document,
 *   or for the run only, and restarts the tool.
 * - `openTypes` and `openTypeById` open the Types dialog on the selection's or a given type.
 * - The Fields chips' commands (`fieldChipActions`), the sticky category values and the Guide
 *   tile's categories.
 *
 * Every command reads `deps()` once when it is called. `runTypedKind` is a render value of the
 * running tool (`runTypedKindOf`): the hook returns it, the commands derive it at call time.
 */
import type { FeatureInstance } from '../../../../../runtime/feature'
import { addFieldChoiceMutation } from '../../../../commands/field-list'
import {
  createSimilarRefusal,
  createSimilarSource,
  type PdfCreateSimilarSource,
} from '../../../../edit/create-similar'
import { guideCategoriesOf } from '../../../../guides/guide-categories-source'
import type { GuideCategoriesSource } from '../../../../guides/guide-categories-field'
import {
  appMarkupTypeMemory,
  markupTypeOfFieldValue,
  NO_MARKUP_TYPE,
  SNAPSHOT_TYPE_MEMORY_KEY,
} from '../../../../markup-types/tool-type'
import { PDF_EDIT_SKETCH_TOOL_ID } from '../../../../measure/sketch'
import type { PdfDocument } from '../../../../model/document'
import type { PdfMarkup, PdfTextMarkupVariant } from '../../../../model/markup'
import {
  isTypedMarkupKind,
  markupTypeById,
  markupTypeValue,
  type PdfTypedMarkupKind,
} from '../../../../model/markup-type'
import { isMeasurementKind } from '../../../../model/measurement'
import { pdfSignatureStore } from '../../../../signatures'
import { newChoiceName } from '../../../../takeoff/zone-sets-dialog'
import {
  appMarkupStyleDefaults,
  categoryChipValue,
  type PdfHostedTool,
} from '../../../../tools/common'
import type { PdfToolHost } from '../../../../tools/host/use-pdf-tool-host'
import {
  MEASURE_CATEGORIES_FIELD,
  setStickyCategory,
} from '../../../../tools/measure/chain/measure-tool-common'
import { PDF_PAINT_BUCKET_TOOL_ID } from '../../../../tools/paint-bucket'
import { isPdfShapeKind, PDF_SHAPE_TOOLS } from '../../../../tools/shapes'
import { PDF_SNAPSHOT_TOOL } from '../../../../tools/snapshot'
import { signatureSimilarRun, type SignatureToolRun } from '../../../../tools/signature'
import { PDF_DRAW_ZONE_TOOL_ID, ZONE_VALUE_FIELD } from '../../../../tools/zone/draw-zone-tool'
import type { HistoryMutation } from '../../../../../shell/history/document-history'
import type { PdfToolId } from '../../../actions'
import { typed } from '../../../app-helpers'
import { statusRowHasField } from '../../../categories-sidebar'
import type { DialogRequestSetter, DialogRequests } from '../../../dialog-requests'
import { createSimilarRun } from '../../../measure-wiring'
import type { PdfOneOffRun } from '../../../pdf-app-support/one-off-run'
import { type PdfFieldChipActions, pdfFieldChipActions } from '../../../status-fields'
import { toast } from '../../../../../ui/components/sonner'
import { definePdfAppFeature } from '../feature'

/** The kind the running tool draws when it takes markup types (MT9); null otherwise. */
export function runTypedKindOf(
  baseHostedTool: Pick<PdfHostedTool<unknown>, 'id' | 'kind'> | null,
): PdfTypedMarkupKind | null {
  return baseHostedTool?.kind &&
    isTypedMarkupKind(baseHostedTool.kind) &&
    // The Paint bucket draws its own Type field (PB8).
    baseHostedTool.id !== PDF_PAINT_BUCKET_TOOL_ID
    ? baseHostedTool.kind
    : null
}

/** What the commands read from the root's render. */
export interface SimilarAndTypesDeps {
  activeDocument: PdfDocument | null
  selectedMarkupList: () => PdfMarkup[]
  startTool: (id: PdfToolId, run?: PdfOneOffRun | null) => void
  /** Declared later in the root (the signature commands). */
  startSignatureRun: (run: SignatureToolRun) => void
  setTextVariant: (variant: PdfTextMarkupVariant) => void
  textTools: readonly PdfHostedTool<unknown>[]
  baseHostedTool: PdfHostedTool<unknown> | null
  oneOff: PdfOneOffRun | null
  tool: PdfToolId
  setMarkupTypeTick: (update: (tick: number) => number) => void
  setTypesDialog: DialogRequestSetter<DialogRequests['typesDialog']>
  runCommand: (mutation: HistoryMutation<PdfDocument>) => string | null
  openCategoriesAt: (setId: string) => void
  setZoneSetsAt: DialogRequestSetter<DialogRequests['zoneSetsAt']>
  setZoneSetsOpen: DialogRequestSetter<DialogRequests['zoneSetsOpen']>
  toolHost: Pick<PdfToolHost, 'toolId' | 'statusRow' | 'send'>
}

export interface SimilarAndTypesApi extends FeatureInstance {
  createSimilar: () => void
  /**
   * Starts the tool Create Similar starts for `source` (a measure tool for its type, or a PDF-2
   * kind's tool with its style, nothing remembered), passed through `wrap` (a Tool Chest Draw
   * tool, item views IV-3). False when the kind has no tool.
   */
  startSimilarRun: (
    source: PdfCreateSimilarSource,
    wrap?: (tool: PdfHostedTool<unknown>) => PdfHostedTool<unknown>,
  ) => boolean
  pickRunMarkupType: (value: unknown) => void
  openTypes: () => void
  /** The Fields chip's new choice: a blank name takes "Choice N"; the refusal or null. */
  createCategory: (fieldId: string, name: string, onAdded: (name: string) => void) => string | null
  manageCategories: (fieldId: string | null) => void
  fieldChipActions: PdfFieldChipActions
  setStickyValue: (setId: string, name: string | null) => void
  guideCategories: () => GuideCategoriesSource | undefined
  openTypeById: (typeId: string) => void
}

export const similarAndTypesFeature = definePdfAppFeature<SimilarAndTypesDeps, SimilarAndTypesApi>(
  'selection-editing.similar-and-types',
  ({ deps }) => {
    const startSimilarRun: SimilarAndTypesApi['startSimilarRun'] = (
      source,
      wrap = (tool) => tool,
    ) => {
      const { setTextVariant, textTools, startTool } = deps()
      const run = createSimilarRun(source, appMarkupStyleDefaults)
      if (!run) return false
      if (run.variant) setTextVariant(run.variant)
      // A PDF-2 kind: its own tool, a copy so the run starts afresh, with the run's style.
      const base =
        run.tool ??
        (() => {
          const kind = run.toolId.slice('pdf-'.length)
          const own = isPdfShapeKind(kind)
            ? (PDF_SHAPE_TOOLS[kind] as unknown as PdfHostedTool<unknown>)
            : textTools.find((candidate) => candidate.id === run.toolId)
          return own ? { ...own } : null
        })()
      if (!base) return false
      startTool(run.toolId, {
        tool: wrap(base),
        ...(run.styles ? { styles: run.styles } : {}),
        // A plain markup's type for that run only.
        ...(run.tool ? {} : { markupTypeId: source.markupTypeId ?? null }),
        ...(run.labelText ? { labelText: run.labelText } : {}),
        ...(run.labelFont ? { labelFont: run.labelFont } : {}),
      })
      return true
    }

    const createSimilar = () => {
      const { selectedMarkupList, startSignatureRun } = deps()
      const source = createSimilarSource(selectedMarkupList())
      if (!source) return void toast.error(createSimilarRefusal(selectedMarkupList()) ?? '')
      // A placed signature: the Signature tool with that markup's art.
      if (source.signature)
        return startSignatureRun(
          signatureSimilarRun(source.signature, source.style, pdfSignatureStore().get()),
        )
      startSimilarRun(source)
    }

    const pickRunMarkupType = (value: unknown) => {
      const {
        activeDocument,
        baseHostedTool,
        oneOff,
        setTextVariant,
        setMarkupTypeTick,
        startTool,
        tool,
      } = deps()
      const runTypedKind = runTypedKindOf(baseHostedTool)
      if (!activeDocument || !runTypedKind || !baseHostedTool) return
      const typeId = markupTypeOfFieldValue(value)
      const forRun = !!oneOff && 'markupTypeId' in oneOff
      if (!forRun)
        appMarkupTypeMemory.write(
          activeDocument.documentId,
          baseHostedTool.id === PDF_SNAPSHOT_TOOL.id ? SNAPSHOT_TYPE_MEMORY_KEY : runTypedKind,
          typeId,
        )
      // A text markup type restarts the tool in its variant.
      const picked =
        runTypedKind === 'text-markup' && typeId
          ? markupTypeById(activeDocument.records, typeId, 'text-markup')
          : undefined
      if (picked)
        setTextVariant(markupTypeValue(picked, 'text-markup', 'variant') as PdfTextMarkupVariant)
      setMarkupTypeTick((tick) => tick + 1)
      startTool(tool, {
        ...(oneOff ?? {}),
        tool: { ...baseHostedTool },
        // The Type wins at the start of the run (BP5): the source's style and label are gone.
        ...(forRun ? { markupTypeId: typeId, styles: undefined, labelText: undefined } : {}),
      })
    }

    const openTypes = () => {
      const { selectedMarkupList, setTypesDialog } = deps()
      const [first] = selectedMarkupList()
      // The selection rides along: Create on a new or duplicated type switches what can take it.
      const markupIds = selectedMarkupList().map((markup) => markup.id)
      const withSelection = markupIds.length ? { markupIds } : {}
      // A measurement's type, a takeoff measurement's condition too, drilled into in the Types
      // dialog (a condition's page in the pane; OK and Cancel close).
      if (first && isMeasurementKind(first.kind) && 'typeId' in first)
        setTypesDialog({ kind: first.kind, typeId: first.typeId, ...withSelection })
      // A plain markup: its kind in the Types dialog's Markups (`TY`).
      else if (first && isTypedMarkupKind(first.kind))
        setTypesDialog({
          kind: first.kind,
          ...(first.markupTypeId ? { typeId: first.markupTypeId } : {}),
          ...withSelection,
        })
      else setTypesDialog({ group: 'measurements', ...withSelection })
    }

    // The Fields chip's new choice (before it Create category): a blank name takes "Choice N", a
    // name the field has is chosen.
    const createCategory = (fieldId: string, name: string, onAdded: (name: string) => void) => {
      const { activeDocument, runCommand } = deps()
      const field = activeDocument?.records.fields?.find((entry) => entry.id === fieldId)
      const named = name.trim() || (field ? newChoiceName(field) : name)
      return runCommand(addFieldChoiceMutation(fieldId, named, { onAdded }))
    }

    // The chips' Edit fields… (TK16d): the Fields dialog on the field, or on the first.
    const manageCategories = (fieldId: string | null) => {
      const { openCategoriesAt, setZoneSetsAt, setZoneSetsOpen } = deps()
      if (fieldId) return openCategoriesAt(fieldId)
      setZoneSetsAt(null)
      setZoneSetsOpen(true)
    }

    // The Fields chips' Create, Edit and Edit fields…: stream H's field list commands on the open
    // document, one undo step each. Built once: the port reads the latest render's document and
    // command.
    const fieldChipActions = pdfFieldChipActions({
      document: () => deps().activeDocument ?? null,
      run: (mutation) => deps().runCommand(mutation),
      manage: manageCategories,
    })

    const setStickyValue = (setId: string, name: string | null) => {
      const { activeDocument, toolHost } = deps()
      if (!activeDocument) return
      setStickyCategory(activeDocument, setId, name)
      // Edit sketch's chip holds the edited item's own values (S9), not the sticky ones.
      if (
        toolHost.toolId !== PDF_EDIT_SKETCH_TOOL_ID &&
        statusRowHasField(toolHost.statusRow, MEASURE_CATEGORIES_FIELD)
      )
        toolHost.send(typed(MEASURE_CATEGORIES_FIELD, categoryChipValue(setId, name ?? '')))
      // Draw zone has no chip: its Category takes the value, a cleared one leaving it as it is.
      if (name && toolHost.toolId === PDF_DRAW_ZONE_TOOL_ID)
        toolHost.send(typed(ZONE_VALUE_FIELD, categoryChipValue(setId, name)))
    }

    // The Guide tile's Categories, when it renders: the open PDF's sets (read as an entry's field
    // opens, `guideCategoriesOf`), Create category adding to them.
    const guideCategories = (): GuideCategoriesSource | undefined => {
      const { activeDocument } = deps()
      return activeDocument
        ? guideCategoriesOf(activeDocument, (setId, name) => {
            let added = ''
            const refusal = createCategory(setId, name, (n) => {
              added = n
            })
            return refusal ? { error: refusal } : { name: added }
          })
        : undefined
    }

    /** Edit of the Inspector's Type row: a condition in its dialog, another type in the types dialog. */
    const openTypeById = (typeId: string) => {
      const { activeDocument, selectedMarkupList, setTypesDialog, baseHostedTool } = deps()
      const runTypedKind = runTypedKindOf(baseHostedTool)
      // Edit type comes from the selection (the Inspector, a bar): it rides along for Create (TD31).
      const markupIds = selectedMarkupList().map((markup) => markup.id)
      const withSelection = markupIds.length ? { markupIds } : {}
      // None: the kind's list (the running tool's, else the selection's), where New type is.
      if (typeId === NO_MARKUP_TYPE) {
        const kind =
          runTypedKind ??
          selectedMarkupList().find((markup) => isTypedMarkupKind(markup.kind))?.kind
        return setTypesDialog(
          kind && isTypedMarkupKind(kind)
            ? { kind, ...withSelection }
            : { group: 'markups', ...withSelection },
        )
      }
      // Drilled into the type, its kind checked.
      const markupType = activeDocument && markupTypeById(activeDocument.records, typeId)
      if (markupType) return setTypesDialog({ kind: markupType.kind, typeId, ...withSelection })
      // A condition too: its page in the Types dialog's pane (TD17); the Takeoff panel, the Markups
      // List and the folder commands keep the Condition dialog.
      const type = activeDocument?.records.measurementTypes.find((item) => item.id === typeId)
      if (type) setTypesDialog({ kind: type.kind, typeId: type.id, ...withSelection })
      // A markup type just made (Make type from selection) is in the next render's document.
      else setTypesDialog({ group: 'markups', typeId, ...withSelection })
    }

    return {
      createSimilar,
      startSimilarRun,
      pickRunMarkupType,
      openTypes,
      createCategory,
      manageCategories,
      fieldChipActions,
      setStickyValue,
      guideCategories,
      openTypeById,
    }
  },
)
