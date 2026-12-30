import { describe, expect, it } from 'vitest'
import type { AuxxDesktopUserRoom, DesktopWindowOpenDocument } from './bridge-types'
import { desktopUserRoomHost, fileNameOf, namedOthers } from './user-room-host'

describe('the user room host over the bridge (DW-4)', () => {
  it('names the other windows from the library, file names without folders', () => {
    expect(fileNameOf('/Users/a/Plans/S-201.pdf')).toBe('S-201.pdf')
    expect(fileNameOf('C:\\Plans\\Block 6.auxx')).toBe('Block 6.auxx')
    expect(fileNameOf(undefined)).toBeUndefined()
    expect(
      namedOthers(
        [
          { kind: 'pdf', libraryId: 'lib-1', filePath: '/x/S-201.pdf' },
          { kind: 'design', libraryId: 'lib-2' },
        ],
        [{ id: 'lib-2', name: 'Jones', cloud: { documentId: 'cloud-2' } }],
      ),
    ).toEqual([
      { libraryId: 'lib-1', cloudId: null, kind: 'pdf', name: 'S-201.pdf', fileName: 'S-201.pdf' },
      { libraryId: 'lib-2', cloudId: 'cloud-2', kind: 'design', name: 'Jones' },
    ])
  })

  it('follows what the main process sends, named once the library is read', async () => {
    let send: ((documents: DesktopWindowOpenDocument[]) => void) | null = null
    const room = {
      onOthers(listener: (documents: DesktopWindowOpenDocument[]) => void) {
        send = listener
        return () => {}
      },
    } as unknown as AuxxDesktopUserRoom
    const host = desktopUserRoomHost(room, {
      listLibrary: async () => [{ id: 'lib-1', name: 'A-101' }],
    })
    let heard = 0
    host.subscribeOthers(() => heard++)
    send!([{ kind: 'pdf', libraryId: 'lib-1' }])
    expect(host.others()).toEqual([{ libraryId: 'lib-1', cloudId: null, kind: 'pdf', name: '' }])
    await Promise.resolve()
    await Promise.resolve()
    expect(host.others()[0]!.name).toBe('A-101')
    expect(heard).toBe(2)
  })
})
