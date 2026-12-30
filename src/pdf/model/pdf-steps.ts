/**
 * The PDF document schema's upgrade steps, oldest first, on the shared chain
 * (`src/upgrade-chain/chain.ts`). A new step is appended here; a merged step never moves and is
 * never removed except when `PDF_BASELINE_SCHEMA` is raised, which removes the steps below it in
 * the same change. `PDF_SCHEMA_VERSION` (`document.ts`) equals `PDF_BASELINE_SCHEMA +
 * PDF_STEPS.length` (`pdf-chain.test.ts`). Steps do not validate: `readPdfDocument` validates the
 * result once (SU5).
 */
import { createUpgradeChain, type UpgradeStep } from '../../upgrade-chain/chain'

/** The oldest PDF schema this build reads. */
export const PDF_BASELINE_SCHEMA = 96

export const PDF_STEPS = [] as const satisfies readonly UpgradeStep[]

export type PdfStepId = (typeof PDF_STEPS)[number]['id']

export const PDF_CHAIN = createUpgradeChain<PdfStepId>({
  versionKey: 'pdfSchemaVersion',
  baseline: PDF_BASELINE_SCHEMA,
  steps: PDF_STEPS,
  noun: 'PDF document',
})
