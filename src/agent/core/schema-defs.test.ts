import { describe, expect, it } from 'vitest'
import { toJSONSchema, z } from 'zod'
import { agentInputSchema, nameAgentSchema, shareRepeatedSchemas } from './schema-defs'

type Json = Record<string, unknown>

/** `schema` with every `$ref` to its `$defs` written out again. */
function inline(schema: Json): Json {
  const defs = (schema.$defs ?? {}) as Json
  const expand = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(expand)
    if (!value || typeof value !== 'object') return value
    const ref = (value as Json).$ref
    if (typeof ref === 'string' && ref.startsWith('#/$defs/'))
      return expand(defs[ref.slice('#/$defs/'.length)])
    return Object.fromEntries(
      Object.entries(value as Json)
        .filter(([key]) => key !== '$defs')
        .map(([key, child]) => [key, expand(child)]),
    )
  }
  return expand(schema) as Json
}

const length = z
  .union([z.number(), z.string()])
  .describe('A length: millimetres, or text in the design units such as "16\'".')
const point = nameAgentSchema(
  'testPoint',
  z.object({ x: length, y: length }).describe('A plan point in Project coordinates.'),
)

describe('agentInputSchema (IL-53)', () => {
  it('writes a repeated point once under $defs, by its name', () => {
    const input = z.strictObject({
      start: point,
      end: point,
      points: z.array(point).optional(),
      name: z.string().optional(),
    })
    const schema = agentInputSchema(input)
    const properties = schema.properties as Record<string, Json>
    expect(properties.start).toEqual({ $ref: '#/$defs/testPoint' })
    expect(properties.end).toEqual({ $ref: '#/$defs/testPoint' })
    expect((properties.points as Json).items).toEqual({ $ref: '#/$defs/testPoint' })
    expect(properties.name).toEqual({ type: 'string' })
    expect(schema.$schema).toBeUndefined()
    expect(JSON.stringify(schema).length).toBeLessThan(
      JSON.stringify(toJSONSchema(input, { io: 'input' })).length,
    )
  })

  it('says the same as the schema written out in full', () => {
    const input = z.strictObject({
      a: point,
      b: z.strictObject({ from: point, to: point, offset: length }),
      c: z.array(z.strictObject({ at: point, height: length })),
      d: length,
    })
    const full = toJSONSchema(input, { io: 'input' }) as Json
    delete full.$schema
    expect(inline(agentInputSchema(input))).toEqual(full)
  })

  it('leaves a schema without repeats as it is', () => {
    const input = z.strictObject({ id: z.string(), count: z.number().optional() })
    const full = toJSONSchema(input, { io: 'input' }) as Json
    delete full.$schema
    expect(agentInputSchema(input)).toEqual(full)
  })

  it('names an unnamed repeat after the first property it was found under', () => {
    const box = {
      type: 'object',
      properties: { width: { type: 'number' }, height: { type: 'number' } },
    }
    const shared = shareRepeatedSchemas({
      type: 'object',
      properties: { frame: structuredClone(box), crop: structuredClone(box) },
    })
    expect(shared.properties).toEqual({
      frame: { $ref: '#/$defs/frame' },
      crop: { $ref: '#/$defs/frame' },
    })
    expect((shared.$defs as Json).frame).toEqual(box)
  })

  it('never shares within property maps or enums, only schemas', () => {
    const long = 'x'.repeat(80)
    const schema = {
      type: 'object',
      properties: { one: { type: 'string', enum: [long, long] }, two: { type: 'string' } },
    }
    expect(shareRepeatedSchemas(structuredClone(schema))).toEqual(schema)
  })
})
