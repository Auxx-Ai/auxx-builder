import type { DocumentFileHost } from './platform'

/**
 * Desktop: opens dropped `.pdf` and `.auxx` files from their paths, as a double-click does
 * (`DocumentFileHost.openDropped`): a PDF stays linked to its file. A `.rvt` or `.dwg` with a path
 * goes to its route (the Revit import, or the DWG route that asks what to do), never opened as a
 * document. Resolves to the files that have no path (the web, or a file from another app's memory),
 * which the caller reads by their bytes.
 */
export async function openDroppedByPath(
  host: Pick<DocumentFileHost, 'openDropped'> | null | undefined,
  files: readonly File[],
): Promise<File[]> {
  if (!host) return [...files]
  const left: File[] = []
  for (const file of files) if (!(await host.openDropped([file]))) left.push(file)
  return left
}
