import { describe, expect, it } from 'vitest'
import { browserImportHost } from './imports'

describe('the browser import host', () => {
  it('reads a picked file whole and reports progress', async () => {
    const bytes = new Uint8Array(200_000).map((_, index) => index % 251)
    const progress: [number, number][] = []
    const read = await browserImportHost().readBytes(new File([bytes], 'plan.pdf'), {
      onProgress: (loaded, total) => progress.push([loaded, total]),
    })
    expect(read).toEqual(bytes)
    expect(progress.at(-1)).toEqual([bytes.length, bytes.length])
  })

  it('rejects with an AbortError once aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(
      browserImportHost().readBytes(new File(['x'], 'a.png'), { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('refuses a file by path', async () => {
    await expect(
      browserImportHost().readBytes({ path: '/tmp/a.auxx', name: 'a.auxx', size: 1 }),
    ).rejects.toBeInstanceOf(TypeError)
  })
})
