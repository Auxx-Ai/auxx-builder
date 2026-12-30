/**
 * What the library does with PDF templates outside the PDF app: the builder, the Estimator and the
 * shell list templates too, and cannot import `src/pdf` (`design-app-not-pdf`), so this works on
 * the kind-neutral library. New template from PDF and Update from current PDF need an open PDF, so
 * they stay off here. Export checks the template in full through the reader the router lends
 * (`readTemplateForExport`). The PDF app has its own actions over its template store
 * (`pdf-library-dialog.tsx`).
 */
import { useEffect, useMemo, useState } from 'react'
import {
  readTemplateForExport,
  TEMPLATE_SECTION_LABELS,
  templateSectionNames,
} from '../persistence/template-document'
import { usePlatform } from '../platform/platform-context'
import { toast } from './components/sonner'
import type { LibraryTemplateActions } from './design-library'

const NO_SECTIONS: readonly string[] = []

/**
 * The template actions of a library dialog. `changed`: read the sections again when it changes (the
 * dialog's list of documents). `enabled` false (closed, or the embed): nothing is read.
 */
export function useLibraryTemplateActions(
  enabled: boolean,
  changed: unknown,
): LibraryTemplateActions {
  const { library, assets, files } = usePlatform()
  const [sections, setSections] = useState<ReadonlyMap<string, readonly string[]>>(() => new Map())
  useEffect(() => {
    if (!enabled) return
    let current = true
    void library.readTemplates().then(
      ({ templates }) => {
        if (!current) return
        setSections(
          new Map(
            templates.map((template) => [
              template.documentId,
              templateSectionNames(template).map((name) => TEMPLATE_SECTION_LABELS[name]),
            ]),
          ),
        )
      },
      () => {},
    )
    return () => {
      current = false
    }
  }, [enabled, library, changed])
  return useMemo(() => {
    const action = async (run: () => Promise<unknown>): Promise<boolean> => {
      try {
        await run()
        return true
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error))
        return false
      }
    }
    return {
      sections: (id) => sections.get(id) ?? NO_SECTIONS,
      newFromPdf: null,
      updateFromPdf: null,
      duplicate: (id) => action(() => library.duplicateTemplate(id)),
      setDefault: (id) => action(() => library.setDefaultTemplate(id)),
      exportAuxx: (id) =>
        action(async () => {
          const read = await readTemplateForExport(await library.readTemplate(id))
          if (read.status === 'refused') throw new Error(read.errors[0])
          const template = read.document
          const { AUXX_EXTENSION, AUXX_MIME, writeTemplateAuxx } = await import(
            '../persistence/auxx-format'
          )
          const named = await Promise.all(
            (template.assetIds ?? []).map(async (assetId) => {
              const blob = await assets.get(assetId).catch(() => null)
              return blob
                ? [
                    {
                      id: assetId,
                      mime: blob.type,
                      bytes: new Uint8Array(await blob.arrayBuffer()),
                    },
                  ]
                : []
            }),
          )
          const bytes = await writeTemplateAuxx(template, named.flat())
          await files.saveFile(
            bytes,
            `${template.name.trim() || 'Template'}${AUXX_EXTENSION}`,
            AUXX_MIME,
          )
        }),
    }
  }, [sections, library, assets, files])
}
