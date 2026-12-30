/**
 * The files of a drop with its folders read through (a dropped folder holds a drawing and its
 * xrefs). A drop of plain files is `dataTransfer.files` as it was, at once; a drop with a folder is
 * read through `webkitGetAsEntry` (as the Estimator's import dialog does) and resolves with every
 * file of every folder, each carrying its `path` in the drop (`DroppedFileInfo.path`,
 * `Site/xrefs/base.dwg`). The entries are taken while the drop event runs: the browser empties
 * `dataTransfer` after it.
 */

/** The part of `DataTransfer` read here. */
export interface DropData {
  files: ArrayLike<File>
  items?: ArrayLike<{
    kind: string
    getAsFile(): File | null
    webkitGetAsEntry?(): FileSystemEntry | null
  }>
}

/** `file` with its path in the drop (`FileSystemEntry.fullPath` without the leading `/`). */
function withPath(file: File, fullPath: string): File {
  const path = fullPath.replace(/^\/+/, '')
  if (path) Object.defineProperty(file, 'path', { value: path, configurable: true })
  return file
}

/** Every file under `entry`, depth first in the order the browser lists them. */
async function filesUnder(entry: FileSystemEntry, out: File[]): Promise<void> {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) =>
      (entry as FileSystemFileEntry).file(resolve, reject),
    )
    out.push(withPath(file, entry.fullPath))
    return
  }
  if (!entry.isDirectory) return
  const reader = (entry as FileSystemDirectoryEntry).createReader()
  // readEntries gives a batch at a time until an empty one.
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject),
    )
    if (!batch.length) break
    for (const child of batch) await filesUnder(child, out)
  }
}

/**
 * The dropped files: an array at once when no folder was dropped, else a promise of the files with
 * the folders read through (a file dropped beside a folder keeps no path).
 */
export function droppedFiles(data: DropData | null | undefined): File[] | Promise<File[]> {
  const plain = Array.from(data?.files ?? [])
  const items = Array.from(data?.items ?? []).filter((item) => item.kind === 'file')
  const taken = items.map((item) => ({
    entry: item.webkitGetAsEntry?.() ?? null,
    file: item.getAsFile(),
  }))
  if (!taken.some(({ entry }) => entry?.isDirectory)) return plain
  return (async () => {
    const out: File[] = []
    for (const { entry, file } of taken) {
      if (entry?.isDirectory) await filesUnder(entry, out)
      else if (file) out.push(file)
    }
    return out
  })()
}
