import { type Camera, Color, Matrix4, OrthographicCamera, ShaderLib, Vector3 } from 'three'
import { BatchedText } from 'troika-three-text'
import { describe, expect, it } from 'vitest'
import {
  patchRunPalette,
  placeFramedRuns,
  RunPalette,
  runsReordered,
  trackTextBlockSyncing,
} from './face-text-batch'
import type { TextBatchLine } from './types'

const line = (key: string): TextBatchLine => ({
  key,
  itemId: key,
  text: key,
  x: 0,
  y: 0,
  rotationRad: 0,
  fontSize: 2,
  color: '#000000',
  opacity: 1,
  clipRect: null,
})

describe('text batches', () => {
  it('places every run in its frame for the camera that draws and collapses one without', () => {
    const run = (key: string) => ({
      member: { matrix: new Matrix4() },
      line: line(key),
      local: new Matrix4().makeTranslation(3, 0, 0),
    })
    const shown = run('shown'),
      hidden = run('hidden')
    const camera = new OrthographicCamera()
    camera.position.set(0, 100, 0)
    const frameOf = ({ key }: TextBatchLine, { position }: Camera, target: Matrix4) => {
      target.makeScale(2, 2, 2).setPosition(position)
      return key === 'shown'
    }
    placeFramedRuns([shown, hidden], frameOf, camera)
    const at = ({ member }: typeof shown, x: number) =>
      new Vector3(x, 0, 0).applyMatrix4(member.matrix)
    expect(at(shown, 1).toArray()).toEqual([8, 100, 0])
    expect(at(hidden, 1).equals(at(hidden, 0))).toBe(true)
  })

  it('tells a new order of the runs it keeps from runs that come and go', () => {
    const kept = new Map(['a', 'b', 'c'].map((key) => [key, null]))
    const reordered = (keys: string[]) => runsReordered(kept, keys.map(line))
    expect(reordered(['a', 'new', 'c'])).toBe(false)
    expect(reordered(['b', 'a', 'c'])).toBe(true)
  })

  it('hands every color to the shader through the 24 bits troika packs', () => {
    const palette = new RunPalette()
    const colors = Array.from(
      { length: 700 },
      (_, i) => `#${(i + 1).toString(16).padStart(6, '0')}`,
    )
    for (const css of colors) palette.indexOf(css)
    const data = palette.uniform.value.image.data as Float32Array
    for (const css of colors) {
      const index = palette.indexOf(css)
      // troika packs `getHex()`; its shader hands on each byte over 256.
      const packed = new Color(index).getHex()
      const bytes = [packed >> 16, (packed >> 8) & 255, packed & 255].map((byte) => byte / 256)
      const read = bytes.reduce((sum, byte) => sum * 256 + Math.floor(byte * 256 + 0.5), 0)
      const held = data.subarray(read * 4, read * 4 + 3)
      new Color(css).toArray().forEach((channel, i) => expect(held[i], css).toBeCloseTo(channel, 6))
    }
    expect(patchRunPalette(ShaderLib.basic.fragmentShader)).toContain('runPalette, ivec2')
  })

  it('keeps textSyncing true across overlapping syncs until the last completes', () => {
    const block = new BatchedText()
    let completed = 0
    trackTextBlockSyncing(block, () => completed++)
    expect(block.userData.textSyncing).toBe(true)

    block.dispatchEvent({ type: 'syncstart' })
    block.dispatchEvent({ type: 'syncstart' })
    block.dispatchEvent({ type: 'synccomplete' })
    expect(block.userData.textSyncing).toBe(true)
    expect(completed).toBe(1)

    block.dispatchEvent({ type: 'synccomplete' })
    expect(block.userData.textSyncing).toBe(false)
    expect(completed).toBe(2)

    // An extra synccomplete (e.g. a cached layout) clamps pending at 0 so the next sync still tracks.
    block.dispatchEvent({ type: 'synccomplete' })
    expect(block.userData.textSyncing).toBe(false)
    block.dispatchEvent({ type: 'syncstart' })
    expect(block.userData.textSyncing).toBe(true)
    block.dispatchEvent({ type: 'synccomplete' })
    expect(block.userData.textSyncing).toBe(false)
    block.dispose()
  })
})
