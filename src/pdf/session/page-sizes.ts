/**
 * The standard page sizes of File › New PDF, listed portrait (width ≤ height) in inches or
 * millimeters as their standard names them. Kept apart from `blank-pdf.ts` (pdf-lib) so the
 * reduced-print check of the scale list reads them without the writer.
 */
export type PageSizeUnit = 'in' | 'mm'
export type PageOrientation = 'portrait' | 'landscape'

export interface PageSize {
  id: string
  label: string
  group: string
  /** Portrait width and height in `unit`. */
  width: number
  height: number
  unit: PageSizeUnit
}

export const PAGE_SIZES: readonly PageSize[] = [
  { id: 'letter', label: 'Letter', group: 'US', width: 8.5, height: 11, unit: 'in' },
  { id: 'legal', label: 'Legal', group: 'US', width: 8.5, height: 14, unit: 'in' },
  { id: 'tabloid', label: 'Tabloid', group: 'US', width: 11, height: 17, unit: 'in' },
  { id: 'ansi-c', label: 'ANSI C', group: 'ANSI', width: 17, height: 22, unit: 'in' },
  { id: 'ansi-d', label: 'ANSI D', group: 'ANSI', width: 22, height: 34, unit: 'in' },
  { id: 'ansi-e', label: 'ANSI E', group: 'ANSI', width: 34, height: 44, unit: 'in' },
  { id: 'arch-a', label: 'ARCH A', group: 'Architectural', width: 9, height: 12, unit: 'in' },
  { id: 'arch-b', label: 'ARCH B', group: 'Architectural', width: 12, height: 18, unit: 'in' },
  { id: 'arch-c', label: 'ARCH C', group: 'Architectural', width: 18, height: 24, unit: 'in' },
  { id: 'arch-d', label: 'ARCH D', group: 'Architectural', width: 24, height: 36, unit: 'in' },
  { id: 'arch-e1', label: 'ARCH E1', group: 'Architectural', width: 30, height: 42, unit: 'in' },
  { id: 'arch-e', label: 'ARCH E', group: 'Architectural', width: 36, height: 48, unit: 'in' },
  { id: 'iso-a4', label: 'A4', group: 'ISO', width: 210, height: 297, unit: 'mm' },
  { id: 'iso-a3', label: 'A3', group: 'ISO', width: 297, height: 420, unit: 'mm' },
  { id: 'iso-a2', label: 'A2', group: 'ISO', width: 420, height: 594, unit: 'mm' },
  { id: 'iso-a1', label: 'A1', group: 'ISO', width: 594, height: 841, unit: 'mm' },
  { id: 'iso-a0', label: 'A0', group: 'ISO', width: 841, height: 1189, unit: 'mm' },
]
