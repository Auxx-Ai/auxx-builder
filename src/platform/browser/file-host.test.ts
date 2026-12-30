import { describe, expect, it } from 'vitest'
import { type BrowserFileEnvironment, browserFileHost } from './file-host'

/** A fake element: records its properties and clicks, dispatches the events a test fires. */
function fakeElement(tag: string) {
  const listeners = new Map<string, () => void>()
  const element = {
    tag,
    clicks: 0,
    files: null as File[] | null,
    addEventListener: (type: string, listener: () => void) => void listeners.set(type, listener),
    click() {
      element.clicks++
    },
    fire: (type: string) => listeners.get(type)?.(),
  } as Record<string, unknown> & { clicks: number; fire(type: string): void; files: File[] | null }
  return element
}

function environment() {
  const created: ReturnType<typeof fakeElement>[] = []
  const blobs: Blob[] = []
  const revoked: string[] = []
  const pending: (() => void)[] = []
  const env: BrowserFileEnvironment = {
    document: {
      createElement: ((tag: string) => {
        const element = fakeElement(tag)
        created.push(element)
        return element
      }) as unknown as Document['createElement'],
    },
    createObjectURL: (blob) => {
      blobs.push(blob)
      return `blob:${blobs.length}`
    },
    revokeObjectURL: (url) => void revoked.push(url),
    later: (task) => void pending.push(task),
  }
  return { env, created, blobs, revoked, pending }
}

describe('browserFileHost', () => {
  it('picks through a file input with the accept list, one file unless multiple', async () => {
    const { env, created } = environment()
    const host = browserFileHost(env)
    const single = host.pickFiles('.pdf,application/pdf')
    const input = created[0]!
    expect(input).toMatchObject({ tag: 'input', type: 'file', accept: '.pdf,application/pdf' })
    expect(input.multiple).toBe(false)
    expect(input.clicks).toBe(1)
    const file = new File(['x'], 'a.pdf')
    input.files = [file]
    input.fire('change')
    expect(await single).toEqual([file])

    const many = host.pickFiles('.png', true)
    expect(created[1]!.multiple).toBe(true)
    created[1]!.fire('cancel')
    expect(await many).toEqual([])
  })

  it('saves through a download link with the name and MIME type, revoked afterwards', async () => {
    const { env, created, blobs, revoked, pending } = environment()
    const saved = await browserFileHost(env).saveFile(
      new Uint8Array([1, 2, 3]),
      'Plan.pdf',
      'application/pdf',
    )
    expect(saved).toBe(true)
    const link = created[0]!
    expect(link).toMatchObject({ tag: 'a', href: 'blob:1', download: 'Plan.pdf', clicks: 1 })
    expect(blobs[0]!.type).toBe('application/pdf')
    expect(new Uint8Array(await blobs[0]!.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
    expect(revoked).toEqual([])
    for (const task of pending) task()
    expect(revoked).toEqual(['blob:1'])
  })

  it('keeps a Blob’s content as given', async () => {
    const { env, blobs } = environment()
    await browserFileHost(env).saveFile(new Blob(['﻿a,b']), 'S.csv', 'text/csv;charset=utf-8')
    expect(blobs[0]!.type).toBe('text/csv;charset=utf-8')
    expect(new Uint8Array(await blobs[0]!.arrayBuffer()).slice(0, 3)).toEqual(
      new Uint8Array([0xef, 0xbb, 0xbf]),
    )
  })

  it('hands a typed Blob (a file kept on disk) to the download as it is, without a copy', async () => {
    const { env, blobs } = environment()
    const file = new File([new Uint8Array([1, 2])], 'Out.rvt', { type: 'application/octet-stream' })
    await browserFileHost(env).saveFile(file, 'Out.rvt', 'application/octet-stream')
    expect(blobs[0]).toBe(file)
  })
})
