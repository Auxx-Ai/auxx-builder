/**
 * The fields a new document's list starts with: the fixed sizes (Height, Deduct, Thickness) and the
 * preset formula fields (Wall area, Volume), the list a document converted from the Default
 * conditions held. The Default conditions themselves give no defaults: a new condition takes its
 * preset formulas when it is made (`applySimplePreset`).
 */
import { FIXED_INPUT_IDS, FIXED_INPUT_NAMES } from '../../project-records/fixed-fields'
import type { PdfField } from './field'

export function builtInSizeFields(): PdfField[] {
  return [
    { id: FIXED_INPUT_IDS.heightMm, name: FIXED_INPUT_NAMES.heightMm, kind: 'length', order: 0 },
    { id: FIXED_INPUT_IDS.deductMm, name: FIXED_INPUT_NAMES.deductMm, kind: 'length', order: 1 },
    { id: 'formula-wall-area', name: 'Wall area', kind: 'number', order: 2, quantity: 'area' },
    { id: 'formula-volume', name: 'Volume', kind: 'number', order: 3, quantity: 'volume' },
    { id: FIXED_INPUT_IDS.depthMm, name: FIXED_INPUT_NAMES.depthMm, kind: 'length', order: 4 },
  ]
}
