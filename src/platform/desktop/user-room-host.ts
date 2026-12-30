/**
 * The user room host of the desktop app's document windows: the neutral `CloudUserRoomHost` over
 * the bridge's `agent.userRoom`. The main process elects the one window that joins the person's
 * user room for agents; this page hears whether it is that window, and as the host it gets the
 * other windows' open documents (named here from the shared library: their names, cloud links and
 * file names) to report beside its own.
 */
import type { CloudOtherWindowDocument, CloudUserRoomHost } from '../../cloud/types'
import type { AuxxDesktopUserRoom, DesktopWindowOpenDocument } from './bridge-types'

/** The library as the host needs it: names and cloud links by id. */
export interface UserRoomHostLibrary {
  listLibrary(): Promise<
    readonly {
      readonly id: string
      readonly name: string
      readonly cloud?: { readonly documentId: string }
    }[]
  >
}

/** The file name of `path` (the last segment, either separator), or undefined. */
export function fileNameOf(path: string | undefined): string | undefined {
  if (!path) return undefined
  const name = path.split(/[\\/]/).pop()
  return name ? name.slice(0, 300) : undefined
}

/** The other windows' documents with their names and cloud links from `entries`. */
export function namedOthers(
  documents: readonly DesktopWindowOpenDocument[],
  entries: Awaited<ReturnType<UserRoomHostLibrary['listLibrary']>>,
): CloudOtherWindowDocument[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  return documents.map((document) => {
    const entry = byId.get(document.libraryId)
    const fileName = fileNameOf(document.filePath)
    return {
      libraryId: document.libraryId,
      cloudId: entry?.cloud?.documentId ?? null,
      kind: document.kind,
      name: (entry?.name ?? fileName ?? '').slice(0, 300),
      ...(fileName ? { fileName } : {}),
    }
  })
}

export function desktopUserRoomHost(
  room: AuxxDesktopUserRoom,
  library: UserRoomHostLibrary,
): CloudUserRoomHost {
  let others: readonly CloudOtherWindowDocument[] = []
  let reading = 0
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of [...listeners]) listener()
  }
  // Listening from the start: the main process sends the list as soon as this page hosts.
  room.onOthers((documents) => {
    const ticket = ++reading
    // At once without names, so a call is forwarded before the library is read.
    others = namedOthers(documents, [])
    notify()
    if (!documents.length) return
    library.listLibrary().then(
      (entries) => {
        if (ticket !== reading) return
        others = namedOthers(documents, entries)
        notify()
      },
      () => {
        /* Unnamed until the next change. */
      },
    )
  })
  return {
    candidate: (listener) => room.candidate(listener),
    others: () => others,
    subscribeOthers(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    forward: (libraryId, call) => room.forward(libraryId, call),
    serve: (run) => room.serve(run),
    setClients: (names) => room.setClients([...names]),
    onClients: (listener) => room.onClients(listener),
  }
}
