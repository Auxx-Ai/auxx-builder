/**
 * The supported PDF document schema bounds for the library store (`library-store.ts`,
 * `library-unreadable.ts`). These constants live in `src/persistence/` because the
 * `design-app-not-pdf` boundary rule (`.dependency-cruiser.cjs`) forbids `src/persistence` from
 * importing `src/pdf`. `src/pdf/model/pdf-chain.test.ts` pins both constants to
 * `PDF_BASELINE_SCHEMA` and `PDF_SCHEMA_VERSION` so they cannot drift.
 */

export const PDF_SUPPORTED_BASELINE_SCHEMA = 96
export const PDF_SUPPORTED_CURRENT_SCHEMA = 96

export const pdfSchemaUnsupportedReason = (version: number): 'older' | 'newer' | null =>
  version < PDF_SUPPORTED_BASELINE_SCHEMA
    ? 'older'
    : version > PDF_SUPPORTED_CURRENT_SCHEMA
      ? 'newer'
      : null
