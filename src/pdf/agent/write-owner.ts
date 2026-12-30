/**
 * Where an edit of the open PDF lands, as every agent write echoes it: a project's Sheets tab
 * writes its project's sheet files (`{ where: 'set', setId }`), any other PDF its own records (`{
 * where: 'pdf', setId: null }`), whatever projects hold it. No UI state: the tab's own project is
 * its store's (`ownProjectOf`). `commitPlan`'s edit envelope takes its `owner` from here.
 */
import type { WriteOwner } from '../../shell/document-owner-rule'
import type { PdfAgentHost } from './host'
import { ownProjectOf } from './own-project'

/** The owner of an edit of `host`'s open PDF (see the file comment). */
export function pdfWriteOwner(host: PdfAgentHost): WriteOwner {
  const setId = ownProjectOf(host, host.document().documentId)
  return setId ? { where: 'set', setId } : { where: 'pdf', setId: null }
}
