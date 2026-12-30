/**
 * The form notices, moved from `pdf-app.tsx`, once per document in this session: scripts that do
 * not run, an XFA form, an encrypted file whose fields are shown read-only.
 */
import { useEffect, useRef } from 'react'
import { toast } from '../../../ui/components/sonner'
import type { PdfFormFieldCache } from '../../forms/field-cache'
import { pdfFormNotices } from '../../forms/form-notices'
import type { PdfSession } from '../../session/pdf-session'

export interface FormNoticesInput {
  session: Pick<PdfSession, 'get'> | null
  readers: Readonly<Record<string, unknown>>
  formFieldCache: Pick<PdfFormFieldCache, 'state'> | null
  /** Bumped when the cache's fields change (`formFieldsRead`). */
  formFieldsRead: number
}

/**
 * Tells each open document's form notices not told yet (`shown` holds `"<id> <notice>"`); nothing
 * for a document whose fields are not read.
 */
export function tellFormNotices(
  shown: Set<string>,
  { session, readers, formFieldCache }: Omit<FormNoticesInput, 'formFieldsRead'>,
  tell: (notice: string) => void,
): void {
  if (!session || !formFieldCache) return
  for (const id of Object.keys(readers)) {
    const document = session.get(id)?.document
    const fields = document ? formFieldCache.state(document.source.assetId) : null
    if (!document || fields?.status !== 'ready') continue
    for (const notice of pdfFormNotices(fields.index.form)) {
      const key = `${id} ${notice}`
      if (shown.has(key)) continue
      shown.add(key)
      tell(notice)
    }
  }
}

export function useFormNotices({
  session,
  readers,
  formFieldCache,
  formFieldsRead,
}: FormNoticesInput): void {
  const formNoticesShown = useRef(new Set<string>())
  useEffect(() => {
    tellFormNotices(formNoticesShown.current, { session, readers, formFieldCache }, (notice) =>
      toast.info(notice),
    )
    // Deps kept as in pdf-app.tsx
  }, [session, readers, formFieldCache, formFieldsRead])
}
