/**
 * A book's template as a total's formula reads it. Here in the contract so the Estimator's starter
 * and agent tools can read it, which `src/takeoff` may not lend. Its shape is
 * `TotalFormulaContext`'s (`project-records/total-formula.ts`), which the contract may not name.
 */
import type { TakeoffTemplate, TakeoffTemplateFamily } from './template'

/** What a book's total may name: the template's fields, families and other totals, by template id. */
export function totalContextOfTemplate(template: TakeoffTemplate) {
  const under = (families: readonly TakeoffTemplateFamily[]): { id: string; name: string }[] =>
    families.flatMap((family) => [{ id: family.id, name: family.name }, ...under(family.families)])
  return {
    totals: template.summary.totals ?? [],
    fields: (template.fields ?? []).map((field) => ({
      id: field.id,
      name: field.name,
      kind: field.kind,
      ...(field.quantity ? { quantity: field.quantity } : {}),
      ...(field.choices ? { choices: field.choices } : {}),
      ...(field.default?.kind === 'formula' ? { formula: field.default.text } : {}),
      ...(field.variables
        ? {
            variables: field.variables.map((variable) => ({
              id: variable.id,
              name: variable.name,
              kind: variable.kind,
              ...(variable.total ? { total: true as const } : {}),
              ...(variable.quantity ? { quantity: variable.quantity } : {}),
              ...(variable.default?.kind === 'formula' ? { formula: variable.default.text } : {}),
              ...(variable.choices ? { choices: variable.choices } : {}),
            })),
          }
        : {}),
    })),
    families: template.groups.flatMap((group) => [
      { id: group.id, name: group.name },
      ...under(group.families),
    ]),
    tabs: template.groups.map((group) => ({ id: group.id, name: group.name })),
  }
}
