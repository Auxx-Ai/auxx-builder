/**
 * The PDF app's Getting started: five steps, each done by a signal of the open PDF (G6) or, for
 * Export, when its action runs. Pure: `pdfGettingStartedSignals` are tested on their own;
 * `registerPdfGettingStarted` puts the catalog in the shell's registry
 * (`src/shell/getting-started/catalog.ts`).
 */
import { Calculator, Download, FileUp, PencilRuler, Waypoints } from 'lucide-react'
import {
  type GettingStartedCatalog,
  registerGettingStarted,
  type SignalInput,
} from '../../shell/getting-started/catalog'
import type { PdfDocument } from '../model/document'
import { isDefaultMeasurementType } from '../model/measurement-type'
import { isMeasurementKind } from '../model/measurement'
import { isTakeoffKind } from '../model/takeoff'

/** What the signals read of the open PDF. */
export type PdfSignalDocument = Pick<PdfDocument, 'records'>

type Signal = (input: SignalInput<PdfSignalDocument>) => boolean

/** The signals by step key (G6): the open PDF and the library rows, samples already left out. */
export const pdfGettingStartedSignals = {
  /** A PDF in the library that is not a sample, or one open from outside the library. */
  'open-pdf': ({ document, entries }) =>
    document !== null || entries.some((entry) => entry.kind === 'pdf'),
  /** A page scale or scale region in the open PDF. */
  calibrate: ({ document }) => (document?.records.calibrations.length ?? 0) > 0,
  /** A measurement markup (a dimension, Linear, Area, Perimeter or Count) in the open PDF. */
  measure: ({ document }) =>
    !!document?.records.markups.some((markup) => isMeasurementKind(markup.kind)),
  /** A takeoff condition of its own: a measurement type of a takeoff kind other than a Default. */
  condition: ({ document }) =>
    !!document?.records.measurementTypes.some(
      (type) => isTakeoffKind(type.kind) && !isDefaultMeasurementType(type),
    ),
} satisfies Record<string, Signal>

export const PDF_GETTING_STARTED: GettingStartedCatalog<PdfSignalDocument> = {
  app: 'pdf',
  steps: [
    {
      key: 'open-pdf',
      label: 'Open a PDF',
      description: 'Open a drawing set from your files.',
      icon: FileUp,
      color: 'blue',
      actionLabel: 'Open PDF',
      actionId: 'pdf.file.open',
      tutorialId: 'pdf.basics',
      doneWhen: pdfGettingStartedSignals['open-pdf'],
    },
    {
      key: 'calibrate',
      label: 'Calibrate a page',
      description: 'Click two points of a known length so every measurement on the page is true.',
      icon: PencilRuler,
      color: 'amber',
      actionLabel: 'Calibrate',
      actionId: 'pdf-calibrate',
      tutorialId: 'pdf.measuring',
      doneWhen: pdfGettingStartedSignals.calibrate,
    },
    {
      key: 'measure',
      label: 'Measure a length or an area',
      description: 'Click along a wall with Linear, or around a room with Area.',
      icon: Waypoints,
      color: 'green',
      actionLabel: 'Linear',
      actionId: 'pdf-measure-polylength',
      tutorialId: 'pdf.measuring',
      doneWhen: pdfGettingStartedSignals.measure,
    },
    {
      key: 'condition',
      label: 'Create a takeoff condition',
      description:
        'Name what you count and measure, such as a slab or a footing, with its own style.',
      icon: Calculator,
      color: 'violet',
      actionLabel: 'New condition',
      actionId: 'takeoff-new-condition',
      tutorialId: 'pdf.takeoff',
      doneWhen: pdfGettingStartedSignals.condition,
    },
    {
      key: 'export',
      label: 'Export with markups',
      description: 'Save a copy of the PDF with your markups that any PDF reader opens.',
      icon: Download,
      color: 'teal',
      actionLabel: 'Export',
      actionId: 'pdf.file.export-pdf',
      tutorialId: 'pdf.basics',
    },
  ],
}

/** Registers the PDF app's catalog (again after an unregister); returns the unregister. */
export const registerPdfGettingStarted = () => registerGettingStarted(PDF_GETTING_STARTED)
