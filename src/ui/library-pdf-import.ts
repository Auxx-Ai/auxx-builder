import { pdfLibraryImporter } from '../platform/pdf-library-importer'
import { toast } from './components/sonner'

/**
 * PDFs dropped on the Projects dialog, copied into the library by the PDF app's import the router
 * lends; a file that fails says so in a toast and is left out. Null where nothing lent the import
 * (the Shopify embed: the dialog then takes no drop).
 */
export function libraryPdfImport():
  | ((files: readonly File[]) => Promise<{ id: string; name: string }[]>)
  | null {
  const importer = pdfLibraryImporter()
  if (!importer) return null
  return async (files) => {
    const run = await importer()
    const imported: { id: string; name: string }[] = []
    for (const file of files)
      try {
        const made = await run(file.name, new Uint8Array(await file.arrayBuffer()))
        imported.push({ id: made.documentId, name: file.name.replace(/\.pdf$/i, '') })
      } catch (error) {
        toast.error(`${file.name}: ${error instanceof Error ? error.message : 'not imported'}`)
      }
    return imported
  }
}
