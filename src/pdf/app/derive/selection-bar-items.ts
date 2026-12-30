/**
 * The selection bar's Arrange, Convert, Combine and Simplify items (out of `pdf-app.tsx`), each
 * over the action state, the action runtime and the keyed definitions.
 */
import type { PdfAlignReasons } from '../../commands/align'
import type { PdfCombineOperation } from '../../edit/combine'
import type { PdfConvertMode } from '../../edit/convert'
import {
  PDF_SIMPLIFY_ACTION_ID,
  type PdfSimplifyPlan,
  pdfSimplifyHint,
  pdfSimplifyPreviewOf,
} from '../../edit/simplify'
import { pdfSimplifyPreviewStore } from '../../edit/simplify-preview'
import type { PdfDocument } from '../../model/document'
import { selectionBarKey } from '../../selection-bar/command-key'
import type {
  PdfSelectionBarArrangeItem,
  PdfSelectionBarCombine,
  PdfSelectionBarConvertItem,
  PdfSelectionBarSimplify,
} from '../../selection-bar/selection-bar'
import type { PdfActionDefinition, PdfActionRuntime, PdfActionState } from '../actions'
import {
  alignRowReason,
  arrangeRowShortcut,
  PDF_ALIGN_ROWS,
  PDF_ARRANGE_ROWS,
} from '../arrange-meta'
import { PDF_COMBINE_ROWS } from '../combine-meta'
import { PDF_CONVERT_ROWS } from '../convert-meta'

/** Arrange ▾: the draw order rows, then Align and Distribute. */
export function selectionBarArrangeItems(input: {
  actionState: Pick<PdfActionState, 'arrangeReasons'>
  actionRuntime: { markups: Pick<PdfActionRuntime['markups'], 'arrange' | 'align'> }
  alignReasons: PdfAlignReasons | undefined
}): PdfSelectionBarArrangeItem[] {
  const { actionState, actionRuntime, alignReasons } = input
  return PDF_ARRANGE_ROWS.map(
    (row): PdfSelectionBarArrangeItem => ({
      command: row.command,
      label: row.label,
      icon: row.iconId,
      shortcut: arrangeRowShortcut(row),
      disabledReason: actionState.arrangeReasons[row.command],
      run: () => actionRuntime.markups.arrange(row.command),
    }),
  ).concat(
    // Align and Distribute after the draw order (decision 5 of agent control v2).
    PDF_ALIGN_ROWS.map((row) => ({
      command: row.id,
      label: row.label,
      icon: row.iconId,
      shortcut: '',
      ...(row.separator ? { separator: true } : {}),
      disabledReason: alignReasons ? alignRowReason(alignReasons, row.command) : null,
      run: () => actionRuntime.markups.align(row.command),
    })),
  )
}

/** Convert ▾ for `mode`: the target kinds the selection can become. */
export function selectionBarConvertItems(
  mode: PdfConvertMode,
  input: {
    actionState: Pick<PdfActionState, 'convertTargets' | 'duplicateTargets' | 'convertReason'>
    actionRuntime: { edit: Pick<PdfActionRuntime['edit'], 'convert'> }
  },
): PdfSelectionBarConvertItem[] {
  const { actionState, actionRuntime } = input
  const targets = mode === 'convert' ? actionState.convertTargets : actionState.duplicateTargets
  const reason = mode === 'convert' ? actionState.convertReason : null
  return PDF_CONVERT_ROWS.filter((row) => targets.includes(row.target)).map((row) => ({
    target: row.target,
    label: row.label,
    icon: row.icon,
    heading: row.heading,
    disabledReason: reason,
    run: () => actionRuntime.edit.convert(row.target, mode),
  }))
}

/** The Combine button and its ▾. */
export function selectionBarCombineItems(input: {
  actionState: Pick<PdfActionState, 'combineReasons'>
  actionRuntime: { edit: Pick<PdfActionRuntime['edit'], 'combine'> }
  combineKeepers: readonly Omit<PdfSelectionBarCombine['keepers'][number], 'run'>[]
}): PdfSelectionBarCombine {
  const { actionState, actionRuntime, combineKeepers } = input
  const combineItem = (operation: PdfCombineOperation) => {
    const row = PDF_COMBINE_ROWS.find((item) => item.operation === operation)!
    return {
      label: row.label,
      icon: row.icon,
      disabledReason: actionState.combineReasons?.[operation] ?? null,
      run: () => actionRuntime.edit.combine(operation),
    }
  }
  return {
    merge: combineItem('merge'),
    keepers: combineKeepers.map((keeper) => ({
      ...keeper,
      run: () => actionRuntime.edit.combine('merge', keeper.keeperId),
    })),
    others: [combineItem('subtract'), combineItem('intersect')],
  }
}

/**
 * Simplify n ▾ (G6): the main part applies the safe cleanup; the ▾ lists it, then the special tools
 * (`toolMenuEntries`, the root's `simplifyToolMenuEntries(…, disabledReason)`).
 */
export function selectionBarSimplifyItems(input: {
  keyedDefinitions: readonly PdfActionDefinition[]
  actionState: PdfActionState
  actionRuntime: PdfActionRuntime
  simplifyPlan: PdfSimplifyPlan | null
  /** The active sheet store's document (the root's `dimensionDocument`). */
  sheetDocument: PdfDocument | undefined
  toolMenuEntries: (disabledReason: string | null) => PdfSelectionBarSimplify['entries']
}): PdfSelectionBarSimplify {
  const { keyedDefinitions, actionState, actionRuntime, simplifyPlan, sheetDocument } = input
  const simplifyDefinition = keyedDefinitions.find(
    (candidate) => candidate.id === PDF_SIMPLIFY_ACTION_ID,
  )
  const simplifyShortcut = (
    selectionBarKey(PDF_SIMPLIFY_ACTION_ID, keyedDefinitions) as { barKey?: readonly string[] }
  ).barKey?.[0]
  const simplifyDisabled = simplifyDefinition?.disabledReason?.(actionState) ?? null
  const runSimplify = () => {
    if (simplifyDefinition) simplifyDefinition.run(actionRuntime)
  }
  return {
    count: simplifyPlan?.removed ?? 0,
    hint:
      simplifyPlan && sheetDocument && simplifyPlan.removed
        ? pdfSimplifyHint(sheetDocument, simplifyPlan)
        : null,
    ...(simplifyShortcut ? { shortcut: simplifyShortcut } : {}),
    disabledReason: simplifyDisabled,
    run: runSimplify,
    preview: (on) =>
      pdfSimplifyPreviewStore.set(on && simplifyPlan ? pdfSimplifyPreviewOf(simplifyPlan) : null),
    entries: [
      {
        id: PDF_SIMPLIFY_ACTION_ID,
        label: 'Simplify',
        description: 'Straight-line and doubled nodes',
        ...(simplifyShortcut ? { shortcut: simplifyShortcut } : {}),
        disabledReason: simplifyDisabled,
        run: runSimplify,
      },
      ...input.toolMenuEntries(simplifyDisabled),
    ],
  }
}
