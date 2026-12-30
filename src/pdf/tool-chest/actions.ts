/**
 * The Tool Chest's commands over the app's ports, for the panel and for `P4-k`'s menus and keys
 * (Tools › Tool Chest, Add to Tool Chest, Import tool set from PDF, Export and Import tool sets).
 * Each returns a refusal message, or null when it did what it says.
 *
 * Item views add Draw or Place: `useTool` arms the placing tool (Place) or the ordinary drawing
 * tool of the tool's kind with its style (Draw, `./draw.ts`, through `armDraw`), the other once
 * with `invert` (Alt-click); Save to tool, Apply tool style to selection, Update tool from
 * selection and Set use.
 *
 * WIRING for `P4-k`: build the ports from the session (`run`: `pdfCommandRefusal(session.run(id,
 * m))`, `putAsset`/`assetBytes`: the session's, `readAnnotations`: `readPdfAnnotationsInWorker`),
 * `pickFile`/`download` over `platform.files` (`FileHost`), the tool host (`arm`, and `armDraw`:
 * Create Similar's run of the source, wrapped) and the toast (`notify`).
 */
import { ensureMarkupTypeMutation } from '../commands/markup-types'
import { isTypedMarkupKind, markupTypeByName } from '../model/markup-type'
import type { PdfRawAnnotationFile } from '../../integrations/pdf/annotations'
import type { PdfFormFields } from '../../integrations/pdf'
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument } from '../model/document'
import { DEFAULT_LEADER_END, type PdfMarkup, savedLineEndSizes } from '../model/markup'
import type { PdfCreateSimilarSource } from '../edit/create-similar'
import { measurementSubjectAndStyle } from '../model/factory'
import { isMeasurementKind } from '../model/measurement'
import type { PdfHostedTool } from '../tools/common'
import { applyToolStyleMutation, applyToolStylePlan } from './apply-style'
import {
  addTools,
  addToolSet,
  findChestTool,
  mergeToolSets,
  nextToolSetName,
  replaceToolContent,
  setToolUse,
  updateTool,
} from './chest'
import { toolFromMarkups } from './capture'
import { FORM_FIELDS_TOOL_MESSAGES, isFormFieldsTool, toolFromFormWidgets } from './form-fields'
import {
  PDF_TOOLS_FILE_EXTENSION,
  PDF_TOOLS_FILE_MIME,
  readToolsFile,
  toolsFileName,
  writeToolsFile,
} from './file'
import { toolSetFromDocument, toolSetFromPdfFile } from './from-pdf'
import { type PdfDrawRunValues, toolDrawRun, withToolDrawRun } from './draw'
import {
  canDrawTool,
  effectiveToolUse,
  type PdfChestTool,
  type PdfMarkupsTool,
  type PdfToolSet,
  type PdfToolUse,
} from './model'
import {
  adoptMeasurementTypeMutation,
  documentMeasurementType,
  type PdfToolStampTarget,
  stampToolMutation,
} from './stamp'
import { pdfToolStampTool, withToolStampRequests } from './stamp-tool'
import type { ToolChestStore } from './store'

export const TOOL_CHEST_MESSAGES = Object.freeze({
  noDocument: 'Open a PDF first.',
  noTools: 'This PDF has no named groups or markups with their own subject to take as tools.',
  unknownTool: 'This tool is no longer in the Tool Chest.',
  storageFull:
    'The Tool Chest could not be saved in this browser; it is kept until the tab closes.',
  unreadablePdf: 'This file could not be read as a PDF.',
  cannotDraw:
    'This tool holds a group, several markups or a kind that is only placed: it is placed.',
  noDrawRun: 'Draw with a Tool Chest tool first: Save to tool keeps the style of that run.',
  noDrawTool: 'There is no tool to draw this kind.',
  formFieldsTool: 'This tool holds form fields: use it in Edit form.',
})

export interface ToolChestPorts {
  store: ToolChestStore
  /** The active tab's document, or null. */
  document(): PdfDocument | null
  /** The selected markup ids of the active tab. */
  selection(): readonly string[]
  /** One undoable command on the active tab's document; the refusal, or null. */
  run(mutation: HistoryMutation<PdfDocument>): string | null
  /** The name of new markups' author (asks once, as every markup tool). */
  author(): Promise<string>
  /** Stores a file a tool names (asset store, else the tab). */
  putAsset(bytes: Uint8Array, mime: string): Promise<unknown>
  assetBytes(assetId: string): Promise<Uint8Array | null>
  readAnnotations(bytes: Uint8Array): Promise<PdfRawAnnotationFile>
  pickFile(accept: string): Promise<File | null>
  download(bytes: Uint8Array, fileName: string, mime: string): void
  /** Arms a hosted tool (the placing tool of a markups tool). */
  arm(tool: PdfHostedTool<unknown>): void
  /**
   * Arms the ordinary drawing tool of `source.kind` as Create Similar does (`createSimilarRun`:
   * the run's style read for the kind, nothing remembered), the hosted tool passed through `wrap`
   * first (`withToolDrawRun`). False when the kind has no tool.
   */
  armDraw(
    source: PdfCreateSimilarSource,
    wrap: (tool: PdfHostedTool<unknown>) => PdfHostedTool<unknown>,
  ): boolean
  /**
   * Arms a form fields tool in the Edit form session: Place puts the group
   * (`placeFormFieldsToolMutation`), Draw draws one field (`drawFormFieldFromToolMutation`). The
   * refusal, or null. Absent (before the session of `FA-d` is wired): such tools are refused.
   */
  armFormFields?(tool: PdfChestTool, use: PdfToolUse): string | null
  /** Selects the stamped markups. */
  select?(ids: readonly string[]): void
  /** A message for the user (a toast or the status bar). */
  notify(message: string): void
}

export interface ToolChestActions {
  /** Add to Tool Chest: the selection as one tool in `setId` (else the first set, made if none). */
  addSelection(setId?: string): string | null
  /**
   * Add to Tool Chest for form field boxes (FA37): the boxes `widgetIds` of the active document's
   * form (the file's read through `fileFields`) as one form fields tool in `setId`.
   */
  addFormFields(
    widgetIds: readonly string[],
    options?: { fileFields?: PdfFormFields | null; setId?: string },
  ): string | null
  /**
   * Picks a tool from the panel: arms it in its use (T1), the other once with `invert` (Alt-click):
   * Place arms the placing tool, Draw the drawing tool of its kind with its style. A tool that
   * cannot draw is placed.
   */
  useTool(toolId: string, options?: { invert?: boolean }): string | null
  /**
   * The tool armed by the last `useTool`, the use it runs in, and whether a Draw run's bar values
   * changed since it started (Save to tool has something to keep), or null.
   */
  armedTool(): PdfArmedTool | null
  /** Forget the armed tool (the app's tool ended). */
  disarm(): void
  /** Save to tool: the armed Draw run's style and ends (a measurement's own values) on its tool. */
  saveToTool(): string | null
  /** Apply tool style to selection: the selected markups of the tool's kind or shape family. */
  applyToolStyle(toolId: string): string | null
  /** Update tool from selection: the selection as the tool, keeping its id, name and place. */
  updateToolFromSelection(toolId: string): string | null
  /** Draw or Place for a tool (T1); Draw is refused for a tool that cannot draw. */
  setUse(toolId: string, use: PdfToolUse): string | null
  /** Stamps a markups tool at a place now (the placing tool's request). */
  stampAt(tool: PdfMarkupsTool, target: PdfToolStampTarget): Promise<string | null>
  /** Import tool set from PDF: the open document's named groups and custom-subject markups. */
  importFromDocument(): string | null
  /** Import tool set from PDF: a PDF file picked from disk. */
  importFromPdfFile(): Promise<string | null>
  /**
   * Exports the sets (all when absent) as one `.auxxtools` file (version 3: no condition
   * templates; they are library templates since `TPL-1`).
   */
  exportSets(setIds?: readonly string[]): Promise<string | null>
  /** Imports the sets of an `.auxxtools` file picked from disk. */
  importToolsFile(): Promise<string | null>
}

/** The tool `useTool` armed (`ToolChestActions.armedTool`). */
export interface PdfArmedTool {
  toolId: string
  use: PdfToolUse
  /** A Draw run whose bar values differ from those it started with. */
  changed: boolean
}

/**
 * What the actions remember between calls: the armed tool and its Draw run's bar values. The app
 * keeps one across renders (`toolChestActions` is called again on every render).
 */
export interface ToolChestArmState {
  armed: {
    toolId: string
    use: PdfToolUse
    values: PdfDrawRunValues | null
    /** The values the run started with (`changed` compares against them). */
    first: string | null
    changed: boolean
  } | null
}

export const toolChestArmState = (): ToolChestArmState => ({ armed: null })

export function toolChestActions(
  ports: ToolChestPorts,
  state: ToolChestArmState = toolChestArmState(),
): ToolChestActions {
  const saved = (ok: boolean) => (ok ? null : TOOL_CHEST_MESSAGES.storageFull)
  const addSet = (set: PdfToolSet) => {
    if (!set.tools.length) return TOOL_CHEST_MESSAGES.noTools
    const name = nextToolSetName(ports.store.get(), set.name)
    const refusal = saved(ports.store.update((chest) => mergeToolSets(chest, [{ ...set, name }])))
    if (!refusal) ports.notify(`Added the tool set ${name} (${set.tools.length} tools).`)
    return refusal
  }

  const stampAt: ToolChestActions['stampAt'] = async (tool, target) => {
    const author = await ports.author()
    let stamped: string[] = []
    let note: string | null = null
    const refusal = ports.run(
      stampToolMutation(tool, target, {
        author,
        onStamped: (ids, said) => {
          stamped = ids
          note = said
        },
      }),
    )
    if (refusal) return refusal
    ports.select?.(stamped)
    if (note) ports.notify(note)
    return null
  }

  const armPlace = (tool: PdfChestTool): string | null => {
    ports.arm(
      withToolStampRequests(
        pdfToolStampTool(tool, {
          canDraw: canDrawTool(tool),
          onSwitchUse: () => {
            const refusal = arm(tool, 'draw')
            if (refusal) ports.notify(refusal)
          },
        }),
        (target) => {
          void stampAt(tool, target).then((refusal) => refusal && ports.notify(refusal))
        },
      ) as PdfHostedTool<unknown>,
    )
    state.armed = { toolId: tool.id, use: 'place', values: null, first: null, changed: false }
    return null
  }

  const armDraw = (tool: PdfChestTool): string | null => {
    const markup = tool.markups[0]
    let typeId: string | undefined
    if (markup && isMeasurementKind(markup.kind) && 'typeId' in markup) {
      const document = ports.document()
      if (!document) return TOOL_CHEST_MESSAGES.noDocument
      const type = tool.measurementTypes.find((t) => t.id === markup.typeId)
      // A Default type every document has: its own id.
      typeId = type ? (documentMeasurementType(document, type) ?? undefined) : markup.typeId
      if (type && !typeId) {
        const refusal = ports.run(
          adoptMeasurementTypeMutation(type, { onType: (id) => (typeId = id) }),
        )
        if (refusal) return refusal
      }
    }
    // A tool naming a markup type: the PDF's type of that name and kind, made from the tool's style
    // when the PDF has none.
    let markupTypeId: string | undefined
    if (markup && tool.typeName && isTypedMarkupKind(markup.kind)) {
      const document = ports.document()
      if (!document) return TOOL_CHEST_MESSAGES.noDocument
      markupTypeId = markupTypeByName(document.records, markup.kind, tool.typeName)?.id
      if (!markupTypeId) {
        const refusal = ports.run(
          ensureMarkupTypeMutation(markup.kind, tool.typeName, markup, {
            onType: (id) => (markupTypeId = id),
          }),
        )
        if (refusal) return refusal
      }
    }
    const run = toolDrawRun(tool, typeId, markupTypeId)
    if (!run) return TOOL_CHEST_MESSAGES.cannotDraw
    const entry: NonNullable<ToolChestArmState['armed']> = {
      toolId: tool.id,
      use: 'draw',
      values: null,
      first: null,
      changed: false,
    }
    const ok = ports.armDraw(run.source, (hosted) =>
      withToolDrawRun(hosted, run, {
        onRunValues: (values) => {
          const text = JSON.stringify(values)
          if (entry.first === null) entry.first = text
          else entry.changed = text !== entry.first
          entry.values = values
        },
        onSwitchUse: () => {
          void armPlace(tool)
        },
      }),
    )
    if (!ok) return TOOL_CHEST_MESSAGES.noDrawTool
    state.armed = entry
    return null
  }

  const arm = (tool: PdfChestTool, use: PdfToolUse): string | null => {
    if (isFormFieldsTool(tool)) {
      if (!ports.armFormFields) return FORM_FIELDS_TOOL_MESSAGES.inSession
      const refusal = ports.armFormFields(tool, use)
      if (!refusal)
        state.armed = { toolId: tool.id, use, values: null, first: null, changed: false }
      return refusal
    }
    return use === 'draw' ? armDraw(tool) : armPlace(tool)
  }

  /** Adds `tool` to `setId` (else the first set, made if none). */
  const addTool = (tool: PdfChestTool, setId?: string): string | null => {
    let target = setId ?? ports.store.get().sets[0]?.id
    const ok = ports.store.update((chest) => {
      let next = chest
      if (!target || !next.sets.some((set) => set.id === target))
        next = addToolSet(next, undefined, { onAdded: (id) => (target = id) })
      return addTools(next, target as string, [tool])
    })
    if (ok) ports.notify(`Added ${tool.name} to the Tool Chest.`)
    return saved(ok)
  }

  return {
    addSelection(setId) {
      const document = ports.document()
      if (!document) return TOOL_CHEST_MESSAGES.noDocument
      const tool = toolFromMarkups(document, ports.selection())
      if ('refusal' in tool) return tool.refusal
      return addTool(tool, setId)
    },

    addFormFields(widgetIds, options = {}) {
      const document = ports.document()
      if (!document) return TOOL_CHEST_MESSAGES.noDocument
      const tool = toolFromFormWidgets(document, widgetIds, { fileFields: options.fileFields })
      if ('refusal' in tool) return tool.refusal
      return addTool(tool, options.setId)
    },

    useTool(toolId, options = {}) {
      const found = findChestTool(ports.store.get(), toolId)
      if (!found) return TOOL_CHEST_MESSAGES.unknownTool
      return arm(found.tool, effectiveToolUse(found.tool, options.invert))
    },

    armedTool: () => {
      const { armed } = state
      return armed ? { toolId: armed.toolId, use: armed.use, changed: armed.changed } : null
    },

    disarm() {
      state.armed = null
    },

    saveToTool() {
      const { armed } = state
      const values = armed?.use === 'draw' ? armed.values : null
      if (!armed || !values) return TOOL_CHEST_MESSAGES.noDrawRun
      const found = findChestTool(ports.store.get(), armed.toolId)
      if (!found) return TOOL_CHEST_MESSAGES.unknownTool
      const ok = ports.store.update((chest) =>
        updateTool(chest, found.tool.id, (tool) => withRunValues(tool, values)),
      )
      if (ok) {
        armed.first = JSON.stringify(values)
        armed.changed = false
        ports.notify(`Saved the style to ${found.tool.name}.`)
      }
      return saved(ok)
    },

    applyToolStyle(toolId) {
      const found = findChestTool(ports.store.get(), toolId)
      if (!found) return TOOL_CHEST_MESSAGES.unknownTool
      if (isFormFieldsTool(found.tool)) return TOOL_CHEST_MESSAGES.formFieldsTool
      const document = ports.document()
      if (!document) return TOOL_CHEST_MESSAGES.noDocument
      const wanted = new Set(ports.selection())
      const selected = document.records.markups.filter((markup) => wanted.has(markup.id))
      const plan = applyToolStylePlan(found.tool, selected)
      if ('refusal' in plan) return plan.refusal
      const refusal = ports.run(applyToolStyleMutation(found.tool, plan.ids))
      if (refusal) return refusal
      const skipped = plan.otherFamily + plan.locked
      ports.notify(
        skipped
          ? `Restyled ${plan.ids.length} of ${selected.length} markups (${skipped} skipped).`
          : `Restyled ${plan.ids.length === 1 ? 'one markup' : `${plan.ids.length} markups`}.`,
      )
      return null
    },

    updateToolFromSelection(toolId) {
      const found = findChestTool(ports.store.get(), toolId)
      if (!found) return TOOL_CHEST_MESSAGES.unknownTool
      if (isFormFieldsTool(found.tool)) return TOOL_CHEST_MESSAGES.formFieldsTool
      const document = ports.document()
      if (!document) return TOOL_CHEST_MESSAGES.noDocument
      const next = toolFromMarkups(document, ports.selection())
      if ('refusal' in next) return next.refusal
      const ok = ports.store.update((chest) => replaceToolContent(chest, toolId, next))
      if (ok) ports.notify(`Updated ${found.tool.name} from the selection.`)
      return saved(ok)
    },

    setUse(toolId, use) {
      const found = findChestTool(ports.store.get(), toolId)
      if (!found) return TOOL_CHEST_MESSAGES.unknownTool
      if (use === 'draw' && !canDrawTool(found.tool)) return TOOL_CHEST_MESSAGES.cannotDraw
      return saved(ports.store.update((chest) => setToolUse(chest, toolId, use)))
    },

    stampAt,

    importFromDocument() {
      const document = ports.document()
      if (!document) return TOOL_CHEST_MESSAGES.noDocument
      return addSet(toolSetFromDocument(document))
    },

    async importFromPdfFile() {
      const file = await ports.pickFile('application/pdf,.pdf')
      if (!file) return null
      try {
        const bytes = new Uint8Array(await file.arrayBuffer())
        const { set, assets } = await toolSetFromPdfFile(bytes, file.name, ports.readAnnotations)
        for (const asset of assets) await ports.putAsset(asset.bytes, asset.mediaType)
        return addSet(set)
      } catch {
        return TOOL_CHEST_MESSAGES.unreadablePdf
      }
    },

    async exportSets(setIds) {
      const chest = ports.store.get()
      const wanted = setIds ? new Set(setIds) : null
      const sets = chest.sets.filter((set) => !wanted || wanted.has(set.id))
      if (!sets.length) return 'There is no tool set to export.'
      const text = await writeToolsFile(sets, ports.assetBytes)
      const name = sets.length === 1 ? sets[0].name : 'Tool Chest'
      ports.download(new TextEncoder().encode(text), toolsFileName(name), PDF_TOOLS_FILE_MIME)
      return null
    },

    async importToolsFile() {
      const file = await ports.pickFile(`${PDF_TOOLS_FILE_EXTENSION},${PDF_TOOLS_FILE_MIME}`)
      if (!file) return null
      const read = await readToolsFile(await file.text())
      if ('refusal' in read) return read.refusal
      for (const asset of read.assets) await ports.putAsset(asset.bytes, asset.mediaType)
      const ok = ports.store.update((chest) => mergeToolSets(chest, read.sets))
      if (ok)
        ports.notify(
          `Imported ${read.sets.length === 1 ? 'one tool set' : `${read.sets.length} tool sets`}.`,
        )
      return saved(ok)
    },
  }
}

/**
 * `markup` with a Draw run's ends in its geometry: a line's or arrow's, or a callout's leader end,
 * whose default stays unsaved as on a drawn callout.
 */
function withRunEnds(markup: PdfMarkup, values: PdfDrawRunValues): PdfMarkup {
  if (values.lineEnds && (markup.kind === 'line' || markup.kind === 'arrow')) {
    // The ends' sizes go with them (ES10); Auto stays unsaved.
    const { endSizesMm: _, ...rest } = markup.geometry
    const sizes = values.endSizesMm
      ? savedLineEndSizes(values.endSizesMm)
      : markup.geometry.endSizesMm
    return {
      ...markup,
      geometry: {
        ...rest,
        lineEnds: [...values.lineEnds],
        ...(sizes ? { endSizesMm: [sizes[0], sizes[1]] } : {}),
      },
    }
  }
  if (values.leaderEnd && markup.kind === 'callout') {
    const { leaderEnd: _, leaderEndSizeMm: oldSize, ...geometry } = markup.geometry
    const size = values.leaderEndSizeMm !== undefined ? values.leaderEndSizeMm : oldSize
    return {
      ...markup,
      geometry: {
        ...geometry,
        ...(values.leaderEnd === DEFAULT_LEADER_END ? {} : { leaderEnd: values.leaderEnd }),
        ...(typeof size === 'number' ? { leaderEndSizeMm: size } : {}),
      },
    }
  }
  return markup
}

/**
 * The tool with a Draw run's bar values (Save to tool): a PDF-2 markup's style and ends; a
 * measurement's own values with its style in force re-resolved from the tool's type.
 */
export function withRunValues(tool: PdfChestTool, values: PdfDrawRunValues): PdfChestTool {
  const [markup, ...rest] = tool.markups
  if (!markup) return tool
  let next: typeof markup
  if (isMeasurementKind(markup.kind) && 'typeId' in markup) {
    const overrides = structuredClone(values.overrides ?? markup.overrides)
    const type = tool.measurementTypes.find((t) => t.id === markup.typeId)
    next = {
      ...markup,
      overrides,
      ...(type
        ? measurementSubjectAndStyle(type, overrides)
        : values.style
          ? { style: structuredClone(values.style) }
          : {}),
    } as typeof markup
  } else {
    next = withRunEnds(markup, values)
    if (values.style) next = { ...next, style: structuredClone(values.style) }
    if (next === markup) return tool
  }
  return { ...tool, markups: [next, ...rest] }
}
