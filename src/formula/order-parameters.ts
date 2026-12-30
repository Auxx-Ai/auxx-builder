/**
 * Dependency order of formula parameters (`orderParameters`): each after the parameters its
 * formula reads, refusing unknown names and cycles. Split from `formula.ts`.
 */
import {
  formulaDependencies,
  parseFormula,
  type FormulaOrderResult,
  type FormulaSyntax,
} from './formula'

/**
 * Orders parameters so each comes after the parameters its formula reads (stable: input order
 * otherwise). Names match case-insensitively (the built-in formulas write `width` for Width).
 * Returns parameter ids. Refuses syntax errors, unknown names and cycles; a cycle is named from the
 * first parameter (in input order) that lies on one: "Width depends on itself through Depth".
 * Formulas parse with `syntax` (family formulas pass `FAMILY_FORMULA_SYNTAX`).
 */
export function orderParameters(
  params: readonly { id: string; name: string; formula?: string }[],
  syntax: FormulaSyntax = DEFAULT_ORDER_SYNTAX,
): FormulaOrderResult {
  // FDS3: a frozen list (a committed family's parameters) is ordered once (per syntax).
  const frozen = Object.isFrozen(params) && params.every(Object.isFrozen)
  let ordered = orderedParameters.get(syntax)
  const known = frozen ? ordered?.get(params) : undefined
  if (known) return known
  const result = orderParameterList(params, syntax)
  if (frozen) {
    if (!ordered) orderedParameters.set(syntax, (ordered = new WeakMap()))
    ordered.set(params, result)
  }
  return result
}

const DEFAULT_ORDER_SYNTAX: FormulaSyntax = {}
/** `orderParameters` of frozen parameter lists, by syntax then list (shared: never mutate). */
const orderedParameters = new WeakMap<FormulaSyntax, WeakMap<object, FormulaOrderResult>>()

function orderParameterList(
  params: readonly { id: string; name: string; formula?: string }[],
  syntax: FormulaSyntax,
): FormulaOrderResult {
  const byName = new Map(params.map((param) => [param.name.toLowerCase(), param]))
  const deps = new Map<string, string[]>()
  for (const param of params) {
    if (param.formula === undefined || param.formula.trim() === '') {
      deps.set(param.id, [])
      continue
    }
    const parsed = parseFormula(param.formula, syntax)
    if (!parsed.ok) return { ok: false, error: `${param.name}: ${parsed.error}` }
    const ids: string[] = []
    for (const name of formulaDependencies(parsed.ast)) {
      const target = byName.get(name.toLowerCase())
      if (!target) return { ok: false, error: `${param.name}: Unknown parameter ${name}` }
      if (!ids.includes(target.id)) ids.push(target.id)
    }
    deps.set(param.id, ids)
  }
  const nameOf = new Map(params.map((param) => [param.id, param.name]))
  for (const param of params) {
    const path = cycleThrough(param.id, deps)
    if (path)
      return {
        ok: false,
        error:
          path.length === 0
            ? `${param.name} depends on itself`
            : `${param.name} depends on itself through ${path.map((id) => nameOf.get(id)).join(', ')}`,
      }
  }
  const order: string[] = []
  const done = new Set<string>()
  const visit = (id: string): void => {
    if (done.has(id)) return
    done.add(id)
    for (const dep of deps.get(id) ?? []) visit(dep)
    order.push(id)
  }
  for (const param of params) visit(param.id)
  return { ok: true, order }
}

/** The shortest path from `start` back to itself (ids strictly between), or null. */
function cycleThrough(start: string, deps: Map<string, string[]>): string[] | null {
  const previous = new Map<string, string>()
  const queue = [start]
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]
    for (const dep of deps.get(id) ?? []) {
      if (dep === start) {
        const path: string[] = []
        for (let at = id; at !== start; at = previous.get(at)!) path.unshift(at)
        return path
      }
      if (dep !== start && !previous.has(dep)) {
        previous.set(dep, id)
        queue.push(dep)
      }
    }
  }
  return null
}
