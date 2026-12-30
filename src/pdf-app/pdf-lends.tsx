/**
 * What the PDF chunk lends to the shared code, loaded on first use: the desktop's reader, writer and
 * importer of `.pdf` files, the library import, project intake and export, the drawing index and
 * the takeoff's ports.
 */
import { useEffect } from 'react'
import { lazyAgentQuantitySource, registerAgentQuantitySource } from '../agent/core/quantities'
import { lendPdfLibraryImporter } from '../platform/pdf-library-importer'
import { usePlatform } from '../platform/platform-context'
import { lendProjectIntake } from '../platform/project-intake'
import { lendProjectMode } from '../platform/project-mode'
import { lendTakeoffPorts } from '../takeoff/contract/ports'
import { registerLevelReviewSource } from '../ui/level-review-port'

const loadPdfApp = () => import('../pdf/index')

export function PdfLends() {
  const { documentFiles, library, assets, projectSheets, files } = usePlatform()
  useEffect(() => {
    const importer = () =>
      loadPdfApp().then(
        (module) => (fileName: string, bytes: Uint8Array) =>
          module.importPdfIntoLibrary({ library, assets }, fileName, bytes),
      )
    documentFiles?.setPdfReader(() => loadPdfApp().then((module) => module.readPdfDocument))
    documentFiles?.setPdfFileWriter(() =>
      loadPdfApp().then((module) => async (value, options) => {
        const read = module.readPdfDocument(value)
        if (read.status === 'refused')
          throw new Error(read.errors[0] ?? 'This PDF document is not valid.')
        return module.writePdfFileBytes(read.document, options)
      }),
    )
    documentFiles?.setPdfImporter(importer)
    const stops = [
      lendPdfLibraryImporter(importer),
      lendProjectIntake(() =>
        loadPdfApp().then((module) =>
          module.createProjectIntakeRunner({ library, assets, projectSheets, desktop: true }),
        ),
      ),
      lendProjectMode(() =>
        loadPdfApp().then((module) =>
          module.createProjectMode({ files, library, assets, projectSheets }),
        ),
      ),
      registerLevelReviewSource(() =>
        import('../pdf/level-review-entry').then((entry) =>
          entry.createLevelReviewSource({ library }),
        ),
      ),
      lendTakeoffPorts(() =>
        import('../takeoff/workbook-ports').then((entry) =>
          entry.createTakeoffWorkbookPorts(library),
        ),
      ),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }, [documentFiles, library, assets, projectSheets, files])
  // The quantities the takeoff's summaries read, on every route.
  useEffect(() => {
    let loaded: { dispose(): void } | null = null
    const unregister = registerAgentQuantitySource(
      lazyAgentQuantitySource(
        () =>
          import('../pdf/quantity-entry').then((entry) => {
            const source = entry.createLibraryPdfQuantitySource({ library, assets, projectSheets })
            loaded = source
            return source
          }),
        [
          'condition',
          'categoryTotals',
          'takeoffTotals',
          'markupParts',
          'rowFormulas',
          'conditions',
          'elements',
          'takeoffScenario',
          'fieldChain',
        ],
      ),
    )
    return () => {
      unregister()
      loaded?.dispose()
    }
  }, [library, assets, projectSheets])
  useEffect(() => {
    let current = true
    let unregister: (() => void) | undefined
    void import('../pdf/agent/read-entry').then((entry) => {
      if (current) unregister = entry.registerDrawingIndex({ library, assets, projectSheets })
    })
    return () => {
      current = false
      unregister?.()
    }
  }, [library, assets, projectSheets])
  return null
}
