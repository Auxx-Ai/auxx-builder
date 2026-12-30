import { beforeEach, describe, expect, it } from 'vitest'
import { resetMarkupClipboardMemory } from './clipboard'
import {
  copyMarker,
  copyMarkerId,
  foreignImages,
  markupCopyText,
  pastedImageFiles,
  pastedText,
  pasteSource,
  readClipboardImages,
  snapshotCopyText,
  type SystemClipboard,
  writeMarkupCopy,
  writeSnapshotCopy,
} from './system-clipboard'

// Test files share a worker (`isolate: false`): a copy made by another file must not lend its id here.
beforeEach(() => resetMarkupClipboardMemory())

const file = (name: string, type: string) => new File([new Uint8Array([1])], name, { type })

describe('the paste rule (Q3: the newest copy wins)', () => {
  it('pastes an image of the system clipboard before the app markups', () => {
    expect(pasteSource({ images: 1, markups: true })).toBe('image')
    expect(pasteSource({ images: 2, markups: false })).toBe('image')
  })

  it('pastes the app markups without an image, and nothing with neither', () => {
    expect(pasteSource({ images: 0, markups: true })).toBe('markups')
    expect(pasteSource({ images: 0, markups: false })).toBe('none')
  })

  it('copying markups replaces what the system clipboard held', async () => {
    const written: string[] = []
    const clipboard: SystemClipboard = {
      writeText: async (text) => void written.push(text),
    }
    writeMarkupCopy(3, clipboard)
    writeMarkupCopy(1, clipboard)
    expect(written).toEqual([markupCopyText(3), '1 markup copied in Auxx PDF'])
    // A browser that refuses, or has no clipboard, changes nothing and throws nothing.
    writeMarkupCopy(1, { writeText: () => Promise.reject(new Error('denied')) })
    writeMarkupCopy(1, null)
  })
})

describe('reading the system clipboard', () => {
  it('takes the image files of a paste event', () => {
    const files = [file('shot.png', 'image/png'), file('notes.txt', 'text/plain')]
    expect(pastedImageFiles({ files }).map((found) => found.name)).toEqual(['shot.png'])
    expect(pastedImageFiles(null)).toEqual([])
  })

  it('reads one image per clipboard item on request', async () => {
    const item = (types: string[]) => ({
      types,
      getType: async (type: string) => new Blob([new Uint8Array([1, 2])], { type }),
    })
    const read = await readClipboardImages({
      read: async () => [
        item(['text/html', 'image/png']),
        item(['text/plain']),
        item(['image/jpeg']),
      ],
    })
    if (read.status !== 'ok') throw new Error(read.status)
    expect(read.files.map((found) => [found.name, found.type])).toEqual([
      ['Pasted image.png', 'image/png'],
      ['Pasted image.jpg', 'image/jpeg'],
    ])
    expect(read.text).toBe('\u0001\u0002')
  })

  it('answers refused when the browser denies or cannot read', async () => {
    expect(await readClipboardImages({})).toEqual({ status: 'refused' })
    expect(await readClipboardImages(null)).toEqual({ status: 'refused' })
    expect(
      await readClipboardImages({ read: () => Promise.reject(new Error('NotAllowedError')) }),
    ).toEqual({ status: 'refused' })
  })
})

describe("the copy marker (a snapshot's picture beside the app clipboard, owner October 20)", () => {
  const id = '7f3a2c1e-0b9d-4e8f-a1b2-c3d4e5f60718'

  it('ends the copy line and is read back from it', () => {
    expect(snapshotCopyText(id)).toBe(`Snapshot copied in Auxx PDF ${copyMarker(id)}`)
    expect(markupCopyText(2, id)).toBe(`2 markups copied in Auxx PDF (auxx:${id})`)
    expect(copyMarkerId(snapshotCopyText(id))).toBe(id)
    expect(copyMarkerId('Pasted from elsewhere')).toBeNull()
    expect(copyMarkerId('')).toBeNull()
    expect(copyMarkerId(null)).toBeNull()
  })

  it("drops the images of the app clipboard's own copy and keeps any other", () => {
    const images = [file('shot.png', 'image/png')]
    expect(foreignImages(images, snapshotCopyText(id), id)).toEqual([])
    // Another copy's marker, another program's text, or no app clipboard: the image wins.
    expect(foreignImages(images, snapshotCopyText('other'), id)).toEqual(images)
    expect(foreignImages(images, 'a screenshot', id)).toEqual(images)
    expect(foreignImages(images, snapshotCopyText(id), undefined)).toEqual(images)
    expect(
      pasteSource({
        images: foreignImages(images, snapshotCopyText(id), id).length,
        markups: true,
      }),
    ).toBe('markups')
  })

  it('reads the text of a paste event', () => {
    expect(
      pastedText({ files: [], getData: (type) => (type === 'text/plain' ? 'hello' : '') }),
    ).toBe('hello')
    expect(pastedText({ files: [] })).toBe('')
    expect(pastedText(null)).toBe('')
  })

  it('writes the picture beside the marker line, or the line alone when refused', async () => {
    const png = new Blob([new Uint8Array([1])], { type: 'image/png' })
    const items: Record<string, Blob | Promise<Blob>>[] = []
    const written: string[] = []
    const clipboard: SystemClipboard = {
      write: async () => undefined,
      writeText: async (text) => void written.push(text),
    }
    const item = (parts: Record<string, Blob | Promise<Blob>>) => {
      items.push(parts)
      return parts as unknown as ClipboardItem
    }
    expect(await writeSnapshotCopy(Promise.resolve(png), id, clipboard, item)).toBeNull()
    expect(Object.keys(items[0])).toEqual(['image/png', 'text/plain'])
    expect(await (items[0]['text/plain'] as Blob).text()).toBe(snapshotCopyText(id))
    expect(written).toEqual([])

    const refusing: SystemClipboard = {
      write: () => Promise.reject(new Error('NotAllowedError')),
      writeText: async (text) => void written.push(text),
    }
    expect(await writeSnapshotCopy(Promise.resolve(png), id, refusing, item)).toBe(
      'NotAllowedError',
    )
    expect(
      await writeSnapshotCopy(Promise.resolve(png), id, { writeText: refusing.writeText }, item),
    ).toMatch(/cannot write pictures/)
    expect(written).toEqual([snapshotCopyText(id), snapshotCopyText(id)])
    expect(await writeSnapshotCopy(Promise.resolve(png), id, null, item)).toMatch(/cannot write/)
    // A picture that failed to draw is the reason the browser refuses.
    const failing = Promise.reject(new Error('The snapshot could not be drawn.'))
    failing.catch(() => undefined)
    const passing: SystemClipboard = {
      write: async ([parts]) =>
        void (await (parts as unknown as Record<string, Promise<Blob>>)['image/png']),
    }
    expect(await writeSnapshotCopy(failing, id, passing, item)).toBe(
      'The snapshot could not be drawn.',
    )
  })
})
