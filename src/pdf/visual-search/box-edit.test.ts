import { describe, expect, it } from 'vitest'
import { editTemplateBox, sameBox, templateBoxGrips } from './box-edit'

const box = { minX: 10, minY: 20, maxX: 30, maxY: 30 }
const page = { widthMm: 100, heightMm: 50 }

describe('the Visual Search box’s grips (owner, October 22)', () => {
  it('has a move grip at the centre, four corners and four sides, no rotate grip', () => {
    const grips = templateBoxGrips(box, 0.1)
    expect(grips.map((grip) => grip.key)).toEqual([
      'move',
      'corner-0',
      'corner-1',
      'corner-2',
      'corner-3',
      'side-0',
      'side-1',
      'side-2',
      'side-3',
    ])
    expect(grips[0]).toMatchObject({ point: { x: 20, y: 25 }, label: 'Move the Visual Search box' })
    expect(grips[3].point).toEqual({ x: 30, y: 30 })
  })

  it('moves the box by its centre, keeping its size', () => {
    expect(editTemplateBox(box, 'move', { x: 50, y: 40 }, page)).toEqual({
      minX: 40,
      minY: 35,
      maxX: 60,
      maxY: 45,
    })
  })

  it('stops a moved box at the page’s edge', () => {
    expect(editTemplateBox(box, 'move', { x: 99, y: 49 }, page)).toEqual({
      minX: 80,
      minY: 40,
      maxX: 100,
      maxY: 50,
    })
  })

  it('resizes from a corner with the opposite corner fixed, and by one side', () => {
    expect(editTemplateBox(box, 'corner-2', { x: 40, y: 35 }, page)).toEqual({
      minX: 10,
      minY: 20,
      maxX: 40,
      maxY: 35,
    })
    expect(editTemplateBox(box, 'side-3', { x: 5, y: 0 }, page)).toEqual({
      minX: 5,
      minY: 20,
      maxX: 30,
      maxY: 30,
    })
  })

  it('clips a resized box to the page', () => {
    expect(editTemplateBox(box, 'corner-2', { x: 140, y: 80 }, page)).toEqual({
      minX: 10,
      minY: 20,
      maxX: 100,
      maxY: 50,
    })
  })

  it('compares boxes', () => {
    expect(sameBox(box, { ...box })).toBe(true)
    expect(sameBox(box, { ...box, maxX: 31 })).toBe(false)
  })
})
