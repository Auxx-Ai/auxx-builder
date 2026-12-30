import { describe, expect, it } from 'vitest'
import type { PdfImageGeometry } from '../../model/stamp'
import {
  croppedImageGeometry,
  flippedImageGeometry,
  imageCornerUvs,
  imageEffectivePpi,
  imageIsStretched,
  imageKeptPixels,
  imagePartBox,
  imageRatio,
  normalizedCrop,
  quarterTurnedBox,
  replacedImageGeometry,
  resizedImageGeometry,
  uncroppedImageBox,
  unstretchedImageGeometry,
} from './image'

/** 400 × 200 px over a box of 80 × 40 mm at (100, 100). */
const image = (extra: Partial<PdfImageGeometry> = {}): PdfImageGeometry => ({
  box: { center: { x: 100, y: 100 }, widthMm: 80, heightMm: 40, rotationDeg: 0 },
  assetId: 'a'.repeat(64),
  mediaType: 'image/png',
  pixelWidth: 400,
  pixelHeight: 200,
  ...extra,
})

const close = (a: { x: number; y: number }, b: { x: number; y: number }) => {
  expect(a.x).toBeCloseTo(b.x, 9)
  expect(a.y).toBeCloseTo(b.y, 9)
}

describe('crop geometry (PIM-2)', () => {
  it('shrinks the box to the kept part, so the picture does not move', () => {
    // The right half, upper three quarters: x from the left, y from the top.
    const cropped = croppedImageGeometry(image(), { x: 0.5, y: 0, width: 0.5, height: 0.75 })
    expect(cropped.crop).toEqual({ x: 0.5, y: 0, width: 0.5, height: 0.75 })
    expect(cropped.box.widthMm).toBeCloseTo(40)
    expect(cropped.box.heightMm).toBeCloseTo(30)
    // Page Y is up: the upper three quarters lie 5 mm above the old center.
    close(cropped.box.center, { x: 120, y: 105 })
    // The whole picture is where it was.
    const whole = uncroppedImageBox(cropped)
    close(whole.center, { x: 100, y: 100 })
    expect(whole.widthMm).toBeCloseTo(80)
    expect(whole.heightMm).toBeCloseTo(40)
  })

  it('crops a cropped image again in the picture’s own fractions, and resets', () => {
    const once = croppedImageGeometry(image(), { x: 0.5, y: 0, width: 0.5, height: 1 })
    const twice = croppedImageGeometry(once, { x: 0.5, y: 0.5, width: 0.25, height: 0.5 })
    close(twice.box.center, { x: 110, y: 90 })
    expect([twice.box.widthMm, twice.box.heightMm]).toEqual([20, 20])
    const reset = croppedImageGeometry(twice, null)
    expect(reset.crop).toBeUndefined()
    close(reset.box.center, { x: 100, y: 100 })
    expect(reset.box.widthMm).toBeCloseTo(80)
    // A full crop is not saved.
    expect(croppedImageGeometry(image(), { x: 0, y: 0, width: 1, height: 1 }).crop).toBeUndefined()
  })

  it('keeps a turned and a stretched box where its picture is', () => {
    const turned = image({
      box: { center: { x: 100, y: 100 }, widthMm: 80, heightMm: 40, rotationDeg: 90 },
    })
    // The picture's right half points up the page on a box turned 90°.
    const cropped = croppedImageGeometry(turned, { x: 0.5, y: 0, width: 0.5, height: 1 })
    close(cropped.box.center, { x: 100, y: 120 })
    expect(cropped.box.rotationDeg).toBe(90)
    close(uncroppedImageBox(cropped).center, { x: 100, y: 100 })
    // A stretch stays: half of a stretched picture is half its box.
    const stretched = image({
      box: { center: { x: 0, y: 0 }, widthMm: 100, heightMm: 10, rotationDeg: 0 },
    })
    const half = croppedImageGeometry(stretched, { x: 0, y: 0, width: 0.5, height: 1 })
    expect([half.box.widthMm, half.box.heightMm]).toEqual([50, 10])
  })

  it('keeps a crop inside the picture with a least size', () => {
    expect(normalizedCrop({ x: -1, y: 0.5, width: 5, height: 5 })).toEqual({
      x: 0,
      y: 0.5,
      width: 1,
      height: 0.5,
    })
    expect(normalizedCrop({ x: 0.2, y: 0.2, width: 0, height: 0 })).toEqual({
      x: 0.2,
      y: 0.2,
      width: 0.01,
      height: 0.01,
    })
  })

  it('reads the kept pixels, the ratio and the resolution of what is shown', () => {
    const cropped = croppedImageGeometry(image(), { x: 0.25, y: 0.5, width: 0.5, height: 0.5 })
    expect(imageKeptPixels(cropped)).toEqual({ x: 100, y: 100, width: 200, height: 100 })
    expect(imageKeptPixels(image())).toEqual({ x: 0, y: 0, width: 400, height: 200 })
    expect(imageRatio(cropped)).toBeCloseTo(2)
    // 400 px over 80 mm: 127 ppi.
    expect(imageEffectivePpi(image())).toBeCloseTo(127)
    expect(imageEffectivePpi(cropped)).toBeCloseTo(127)
  })
})

describe('flip, stretch, turn and replace (PIM-2)', () => {
  it('flips what is shown inside its box, and back', () => {
    const flipped = flippedImageGeometry(image(), 'x')
    expect(flipped).toEqual({ ...image(), flipX: true })
    expect(flippedImageGeometry(flipped, 'x')).toEqual(image())
    expect(flippedImageGeometry(flipped, 'y')).toEqual({ ...image(), flipX: true, flipY: true })
  })

  it('finds a part of a flipped picture on its mirrored side', () => {
    const flipped = image({ flipX: true, flipY: true })
    // The picture's left top quarter shows at the box's right bottom.
    const part = imagePartBox(flipped, { x: 0, y: 0, width: 0.5, height: 0.5 })
    close(part.center, { x: 120, y: 90 })
    // Cropping a flipped image keeps the picture in place too.
    const cropped = croppedImageGeometry(flipped, { x: 0, y: 0, width: 0.5, height: 0.5 })
    close(cropped.box.center, { x: 120, y: 90 })
    close(uncroppedImageBox(cropped).center, { x: 100, y: 100 })
  })

  it('gives the texture coordinates of the box corners', () => {
    expect(imageCornerUvs(image())).toEqual([
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ])
    // The right half, top half: u 0.5 to 1, v (up) 0.5 to 1.
    const crop = { x: 0.5, y: 0, width: 0.5, height: 0.5 }
    expect(imageCornerUvs({ crop })).toEqual([
      [0.5, 0.5],
      [1, 0.5],
      [0.5, 1],
      [1, 1],
    ])
    expect(imageCornerUvs({ crop, flipX: true })[0]).toEqual([1, 0.5])
    expect(imageCornerUvs({ crop, flipY: true })[0]).toEqual([0.5, 1])
  })

  it('undoes a stretch with Reset ratio and a resize with Reset size', () => {
    const stretched = image({
      box: { center: { x: 50, y: 50 }, widthMm: 80, heightMm: 10, rotationDeg: 30 },
    })
    expect(imageIsStretched(stretched)).toBe(true)
    expect(imageIsStretched(image())).toBe(false)
    const reset = unstretchedImageGeometry(stretched)
    expect(reset.box).toEqual({
      center: { x: 50, y: 50 },
      widthMm: 80,
      heightMm: 40,
      rotationDeg: 30,
    })
    // Reset size: the kept half of a picture whose whole is 200 × 100 mm on paper.
    const half = croppedImageGeometry(stretched, { x: 0, y: 0, width: 0.5, height: 1 })
    const sized = resizedImageGeometry(half, { widthMm: 200, heightMm: 100 })
    expect([sized.box.widthMm, sized.box.heightMm]).toEqual([100, 100])
    expect(sized.box.center).toEqual(half.box.center)
  })

  it('turns a box a quarter turn about its center', () => {
    const { box } = image()
    expect(quarterTurnedBox(box, 'left').rotationDeg).toBe(90)
    expect(quarterTurnedBox(box, 'right').rotationDeg).toBe(270)
    expect(quarterTurnedBox({ ...box, rotationDeg: 300 }, 'left').rotationDeg).toBe(30)
    expect(quarterTurnedBox(box, 'left').center).toEqual(box.center)
  })

  it('replaces the picture keeping the center, width and turn, and clears the crop', () => {
    const from = croppedImageGeometry(image({ flipX: true }), { x: 0, y: 0, width: 0.5, height: 1 })
    const replaced = replacedImageGeometry(from, {
      assetId: 'b'.repeat(64),
      mediaType: 'image/jpeg',
      pixelWidth: 100,
      pixelHeight: 300,
    })
    expect(replaced).toEqual({
      box: { center: from.box.center, widthMm: 40, heightMm: 120, rotationDeg: 0 },
      assetId: 'b'.repeat(64),
      mediaType: 'image/jpeg',
      pixelWidth: 100,
      pixelHeight: 300,
      flipX: true,
    })
  })
})
