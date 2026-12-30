/**
 * The example rows of a cost book's Takeoff template tab, worked out: the PDF side lends one
 * function, which works out a template's example rows as a project made from the template would
 * work out hand rows with the same values (`src/pdf/takeoff/template-examples.ts`), and the cost
 * book reads it here. The router lends it on every route with the PDF app, loaded on first use;
 * with none lent, `templateExamples` answers null and the template's grid says so.
 *
 * Structural types only: the shell imports nothing of either app.
 */
import type { TakeoffDrawnAs, TakeoffFieldValue } from '../takeoff/contract/fields'
import type { TakeoffTemplate } from '../takeoff/contract/template'

/** The book a template is worked out for: a project names its copies by it. */
export interface TemplateExampleBook {
  bookId: string
  bookName: string
  trade?: string
  template: TakeoffTemplate
}

/** One example row: a family of the template, its drawn measure and the values typed over its defaults. */
export interface TemplateExampleAsk {
  /** The template family the row reads in. */
  familyId: string
  /** How it is drawn (the family's Drawn as). */
  drawnAs: TakeoffDrawnAs
  /** Measures by name ("Area" in mm², "Length" in mm, "Count"), read before any field. */
  measures: Readonly<Record<string, number | null>>
  /** Values typed on the row over its family's defaults, by template field id; null: "(No value)". */
  values: Readonly<Record<string, TakeoffFieldValue | null>>
}

/** What a row's fields come to, by template field id. */
export interface TemplateExampleAnswer {
  /** Each formula field's value on the row (work items among them); null: no value. */
  formulas: Readonly<Record<string, number | null>>
  /** A formula field the book does not hold (a preset such as Volume), by name. */
  formulasByName: Readonly<Record<string, number | null>>
  /** Each field's constant default for the row's family (its own, a family's, the field's). */
  defaults: Readonly<Record<string, TakeoffFieldValue | null>>
}

/** The lent function: one answer per ask, in order; null when the template cannot be made. */
export type TemplateExamples = (
  book: TemplateExampleBook,
  asks: readonly TemplateExampleAsk[],
) => TemplateExampleAnswer[] | null

let lent: (() => Promise<TemplateExamples>) | null = null
let loaded: Promise<TemplateExamples | null> | null = null

/** Lends the function, loaded by `load` on first use; the returned call takes it back. */
export function lendTemplateExamples(load: () => Promise<TemplateExamples>): () => void {
  lent = load
  loaded = null
  return () => {
    if (lent !== load) return
    lent = null
    loaded = null
  }
}

/** The lent function once loaded, else null (none lent, or it failed to load). */
export function templateExamples(): Promise<TemplateExamples | null> {
  if (!lent) return Promise.resolve(null)
  loaded ??= lent().catch(() => null)
  return loaded
}
