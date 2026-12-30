import { expect, it } from 'vitest'
import {
  type Column,
  countOf,
  ITEMS,
  type Kind,
  type Layout,
  MAX_FLOORS,
  placeColumns,
  placeOf,
} from './scene-items'

const layout = (change: Partial<Layout>): Layout => ({
  mode: 'model',
  floors: 3,
  spread: 0,
  slab: 1,
  ...change,
})
const visible = (change: Partial<Layout>) =>
  ITEMS.filter((item) => placeOf(item, layout(change)).size.every((side) => side > 0))

it('shows exactly the floors asked for, and the counts are of what is seen', () => {
  for (const mode of ['model', 'count'] as const)
    for (let floors = 1; floors <= MAX_FLOORS; floors++) {
      const seen = visible({ mode, floors })
      expect(
        seen.every((item) => item.floor < floors),
        `${mode} ${floors}`,
      ).toBe(true)
      for (const kind of ['slab', 'column', 'wall', 'core', 'light'] satisfies Kind[])
        expect(seen.filter((item) => item.kind === kind).length, `${mode} ${floors} ${kind}`).toBe(
          countOf(kind, floors),
        )
    }
})

it('lays only the lowest floor on the sheet, without its slab', () => {
  const seen = visible({ mode: 'sheet' })
  expect(seen).toEqual(ITEMS.filter((item) => item.floor === 0 && item.kind !== 'slab'))
})

it('grows the slab downward, so what stands on it stays', () => {
  const slab = ITEMS.find((item) => item.kind === 'slab' && item.floor === 1)!
  const top = (thick: number) => {
    const { at, size } = placeOf(slab, layout({ slab: thick }))
    return at[1] + size[1] / 2
  }
  expect(top(3)).toBeCloseTo(top(1))
})

it('stands the three states in equal columns that meet, clear of the sides', () => {
  const columns: Column[] = [0, 1, 2].map(() => ({ x: 0, y: 0, width: 0, height: 0 }))
  for (const width of [360, 1512]) {
    placeColumns(columns, width, 800, 0.25, 0.75)
    const [first, second, third] = columns as [Column, Column, Column]
    expect(first.x, `${width}`).toBeGreaterThan(0)
    expect(width - third.x - third.width, `${width}`).toBeCloseTo(first.x)
    expect(first.x + first.width, `${width}`).toBeCloseTo(second.x)
    expect(second.x + second.width, `${width}`).toBeCloseTo(third.x)
    for (const { y, height } of columns) expect([y, y + height], `${width}`).toEqual([200, 600])
  }
})
