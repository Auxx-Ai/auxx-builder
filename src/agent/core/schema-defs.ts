/**
 * Shorter tool definitions (improvement log IL-53): a schema written out more than once in one
 * tool's input (a plan point in `start`, `end` and every item of `points`, a length in each of
 * them) is written once under `$defs` and referred to with `$ref` wherever it appears. MCP and
 * WebMCP send each tool's `inputSchema` on its own, so the definitions are per tool; a `$ref` to
 * `#/$defs/…` within the same schema is plain JSON Schema 2020-12, which every client that reads
 * the schemas follows. Inputs are still validated by the tool's zod schema, never by this JSON.
 *
 * A shared schema is named by `nameAgentSchema` (the point is `point`, a length `length`), else by
 * the first property it was found under.
 */
import { toJSONSchema, type ZodType } from 'zod'

type Json = Record<string, unknown>

/** Below this many characters a repeated schema is left in place (a `$ref` would save too little). */
const MIN_SHARED_LENGTH = 60

const names = new Map<string, string>()

/**
 * Names `schema` in the `$defs` of every tool input that repeats it (`#/$defs/<name>`); returns
 * `schema`. Call it where the shared schema is declared.
 */
export function nameAgentSchema<S extends ZodType>(name: string, schema: S): S {
  names.set(JSON.stringify(jsonOf(schema)), name)
  return schema
}

const jsonOf = (schema: ZodType): Json => {
  const json = toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Json
  delete json.$schema
  return json
}

/**
 * The JSON Schema of a tool input as transports list it: the input as the model writes it, without
 * the `$schema` key (2020-12 is the MCP default), repeated schemas moved to `$defs`.
 */
export function agentInputSchema(input: ZodType): Json {
  return shareRepeatedSchemas(jsonOf(input))
}

/**
 * Calls `visit` on every subschema of `schema` (not `schema` itself), with a name for it: the
 * property it is under, or for an item or option the property it belongs to with `Item` or
 * `Option` (`points` → `pointsItem`), never a keyword such as `items` or `anyOf`.
 */
function eachSubschema(
  schema: Json,
  visit: (child: Json, key: string) => void,
  parentKey = 'shared',
): void {
  const walk = (value: unknown, key: string) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return
    visit(value as Json, key)
    eachSubschema(value as Json, visit, key)
  }
  for (const [keyword, value] of Object.entries(schema)) {
    if (keyword === 'properties' || keyword === 'patternProperties' || keyword === '$defs') {
      for (const [key, child] of Object.entries((value as Json) ?? {})) walk(child, key)
    } else if (keyword === 'items' || keyword === 'additionalProperties') {
      walk(value, `${parentKey}Item`)
    } else if (keyword === 'not' || keyword === 'propertyNames') {
      walk(value, parentKey)
    } else if (keyword === 'prefixItems') {
      if (Array.isArray(value)) for (const child of value) walk(child, `${parentKey}Item`)
    } else if (keyword === 'anyOf' || keyword === 'oneOf' || keyword === 'allOf') {
      if (Array.isArray(value)) for (const child of value) walk(child, `${parentKey}Option`)
    }
  }
}

/** Replaces, in place, each subschema of `schema` for which `replace` returns a value (its children are then left alone). */
function replaceSubschemas(schema: Json, replace: (child: Json) => Json | undefined): void {
  const swap = (value: unknown): unknown => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    const replaced = replace(value as Json)
    if (replaced) return replaced
    replaceSubschemas(value as Json, replace)
    return value
  }
  for (const [keyword, value] of Object.entries(schema)) {
    if (keyword === 'properties' || keyword === 'patternProperties' || keyword === '$defs') {
      const map = (value as Json) ?? {}
      for (const key of Object.keys(map)) map[key] = swap(map[key])
    } else if (
      keyword === 'items' ||
      keyword === 'additionalProperties' ||
      keyword === 'not' ||
      keyword === 'propertyNames'
    ) {
      schema[keyword] = swap(value)
    } else if (
      keyword === 'anyOf' ||
      keyword === 'oneOf' ||
      keyword === 'allOf' ||
      keyword === 'prefixItems'
    ) {
      if (Array.isArray(value)) schema[keyword] = value.map(swap)
    }
  }
}

const identifier = (text: string): string => text.replace(/[^A-Za-z0-9_]/g, '_') || 'shared'

/**
 * `schema` with each subschema written out twice or more (and long enough to gain from it) moved
 * to `$defs`, largest first, so a point's lengths are shared through the point. The input is
 * changed and returned.
 */
export function shareRepeatedSchemas(schema: Json): Json {
  const defs: Json = { ...((schema.$defs as Json | undefined) ?? {}) }
  delete schema.$defs
  for (;;) {
    const counts = new Map<string, { count: number; key: string }>()
    const count = (child: Json, key: string) => {
      if (typeof child.$ref === 'string' && Object.keys(child).length === 1) return
      const text = JSON.stringify(child)
      if (text.length < MIN_SHARED_LENGTH) return
      const seen = counts.get(text)
      if (seen) seen.count += 1
      else counts.set(text, { count: 1, key })
    }
    eachSubschema(schema, count)
    for (const def of Object.entries(defs)) {
      count(def[1] as Json, def[0])
      eachSubschema(def[1] as Json, count, def[0])
    }
    let best: { text: string; key: string; saved: number } | null = null
    for (const [text, { count: n, key }] of counts) {
      if (n < 2) continue
      const refLength = `{"$ref":"#/$defs/${key}"}`.length
      const saved = n * (text.length - refLength) - text.length - key.length - 3
      if (saved > 0 && (!best || saved > best.saved)) best = { text, key, saved }
    }
    if (!best) break
    let name = names.get(best.text) ?? identifier(best.key)
    for (let suffix = 2; name in defs; suffix += 1)
      name = `${names.get(best.text) ?? identifier(best.key)}${suffix}`
    const ref = { $ref: `#/$defs/${name}` }
    const target = best.text
    const replace = (child: Json) => (JSON.stringify(child) === target ? { ...ref } : undefined)
    replaceSubschemas(schema, replace)
    for (const key of Object.keys(defs)) {
      const def = defs[key] as Json
      if (JSON.stringify(def) === target) continue
      replaceSubschemas(def, replace)
    }
    defs[name] = JSON.parse(target)
  }
  if (Object.keys(defs).length) schema.$defs = defs
  return schema
}
