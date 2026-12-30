/**
 * How markups are committed to the active document: by a tool, or by a text selection command.
 * Built on every render from that render's values, as the root's object literal was; the stitched
 * plan's seam is read from its ref when a commit runs.
 */
import { seamCutMutation, seamDraftParts, seamDraftRefusal } from '../../../../commands/seam-items'
import type { PdfDocument } from '../../../../model/document'
import type { PdfSession } from '../../../../session/pdf-session'
import { projectViewMeta } from '../../../../store/project-view'
import { areaOverlapPrompt } from '../../../../tools/area-overlap'
import type { PdfToolCommitEnv } from '../../../../tools/common'
import {
  withNewMarkupLabel,
  withNewMarkupLabelFont,
  withNewMarkupTypes,
} from '../../../../markup-types/tool-type'
import type { SheetStores } from '../../../use-sheet-stores'

type SeamFrame = Parameters<typeof seamDraftParts>[1]
type Store = NonNullable<ReturnType<SheetStores['storeFor']>>

export interface ToolCommitEnvInput {
  activeId: string | null
  session: Pick<PdfSession, 'get'> | null
  sheetStores: Pick<SheetStores, 'run'>
  activeStore: Store | null | undefined
  /** The active tab's view now (`activeView`). */
  activeView: () => PdfDocument | null | undefined
  /** The stitched plan's seam (a ref, read at commit). */
  stitchSeam: { readonly current: { tabId: string; frame: SeamFrame } | null }
  newLabelText: Parameters<typeof withNewMarkupLabel>[1]
  newLabelFont: Parameters<typeof withNewMarkupLabelFont>[1]
  runMarkupTypeId: Parameters<typeof withNewMarkupTypes>[1]
  author: PdfToolCommitEnv['author']
  styles: PdfToolCommitEnv['styles']
  /** The app's confirm dialog (`useConfirm`). */
  confirm: (prompt: ReturnType<typeof areaOverlapPrompt>) => Promise<unknown>
}

export function toolCommitEnv(input: ToolCommitEnvInput): PdfToolCommitEnv {
  const { activeId, session, sheetStores, stitchSeam } = input
  const store = input.activeStore
  /** The seam's sheets of the active tab, or null when no stitched plan is drawn on. */
  const seamOf = () => {
    const seam = stitchSeam.current
    if (!seam || seam.tabId !== activeId || !store) return null
    return { seam, refs: seam.frame.cells.flatMap((cell) => store.refOf(cell.pageId) ?? []) }
  }
  return {
    history: () => (activeId && session?.get(activeId)?.history) || null,
    run: (mutate, after) => {
      if (!activeId || !session) return { status: 'rejected', errors: ['This PDF is not open.'] }
      const made = withNewMarkupTypes(
        withNewMarkupLabelFont(withNewMarkupLabel(mutate, input.newLabelText), input.newLabelFont),
        input.runMarkupTypeId,
      )
      // A tool's shape across a seam of a stitched plan: one piece per sheet, one commit.
      const seam = stitchSeam.current
      return sheetStores.run(
        activeId,
        seamCutMutation(made, seam?.tabId === activeId ? seam.frame : null, { afterCut: after }),
      )
    },
    document: () => input.activeView() ?? null,
    author: input.author,
    styles: input.styles,
    refuse: (drafts) => {
      const at = seamOf()
      if (!at || !store) return null
      const view = store.viewOf(at.refs)
      return seamDraftRefusal(view, drafts as never, at.seam.frame, (pageId) => {
        const meta = projectViewMeta(view)
        const sheetId = meta ? meta.pageSheets.get(pageId) : null
        return !meta || (!!sheetId && meta.sheets.has(sheetId))
      })
    },
    prepare: async () => {
      const at = seamOf()
      if (!at || !store) return null
      try {
        await store.ensureLoaded(at.refs)
        return null
      } catch {
        return 'The sheets of this plan could not be read. Nothing was saved.'
      }
    },
    areaPieces: (draft) => {
      const seam = stitchSeam.current
      if (!seam || seam.tabId !== activeId || !store) return null
      const pieces = seamDraftParts(draft as never, seam.frame)
      if (!pieces) return null
      const refs = seam.frame.cells.flatMap((cell) => store.refOf(cell.pageId) ?? [])
      return { document: store.viewOf(refs), pieces }
    },
    // A new Area over another condition's offers to subtract it from them.
    areaOverlap: async (question) => (await input.confirm(areaOverlapPrompt(question))) === true,
  }
}
