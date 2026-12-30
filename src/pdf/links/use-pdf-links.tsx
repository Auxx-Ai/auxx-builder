/**
 * Links in the PDF app (PDF-5 plan; P5-d): the Link tool's requests and the link dialog, following
 * a link from the Select tool, the Back stack, Edit link and Locate file…. The app supplies its
 * session, the library and how to show a place (`PdfLinksHost`); this hook keeps the dialogs, the
 * Back stack and the "cannot be found" state, and returns what the app wires:
 *
 * - `tool`: the Link tool hosted with its requests (Markup › Links › Hyperlink, `HL`);
 * - `createLink({ documentId, pageId, hotspot })`: the link dialog for a hotspot drawn or given by
 *   the caller (the Link tool; the proposed Select text tool, for a hotspot over text);
 * - `follow(documentId, markupId)`: a ⌘/Ctrl-click on a link or its Go to button (`onLinkClick`; a
 *   plain click selects it). A page target opens in the current tab; a document target opens or
 *   switches to that document's tab at its page; a URL opens in a new browser tab (the system
 *   browser on desktop), `noopener`. A followed link pushes the current place on the Back stack
 *   first. On desktop (`files`) a document that is not in the library opens from its relative path
 *   as Open file opens a file; With `newTab` (⌘/Ctrl-click or a middle-click on a project's Sheets
 *   tab) a page target the host can show in a new tab (`showInNewTab`: a project's sheet) goes
 *   there, with nothing pushed on the Back stack; any other target is followed as without it;
 * - `copyTarget(documentId, markupId)`: Copy link target (`linkTargetText`);
 * - `back()` and `canGoBack`: Document › Back (Alt ←) and the status bar's Back;
 * - `jump(place)`: a jump that is not a link (a level, discipline or aspect of the scene toolbar's
 *   Levels group, a match line, `goto_view`): the current place is pushed on the Back stack, then
 *   `place` is shown as a followed link's is;
 * - `editLink(documentId, markupId)`: Edit link (the Inspector, the selection bar, Markup menu);
 * - `missing` and `PdfLinkMissingStatus`: the action bar's message when a target cannot be found,
 *   with Locate file… for a document target: the library picker on the web, the system's file
 *   picker on desktop (`files.locate`);
 *
 * A document target records its path relative to the linking document's file when both have files
 * (`withLinkRelativePath`), whenever a link is made, edited or located.
 *
 * Links follow sheets: a link to a revision of a register sheet opens the sheet's current revision
 * (`resolveLinkAction`'s register). The register of the linking document is read through the host's
 * `register`, else through the platform's library (`createSheetFileSource`'s `registerOfDocument`),
 * kept a few seconds per document.
 * - `dialogs`: the link dialog and the Locate file picker, mounted once by the app.
 */
import { FileSearch } from 'lucide-react'
import { type ReactNode, useMemo, useRef, useState } from 'react'
import { usePlatformLibrary } from '../../platform/platform-context'
import type { HistoryMutation } from '../../shell/history/document-history'
import { ActionBarButton, EditorActionStatus } from '../../shell/ui/editor-action-status'
import { newPdfId, type PdfDocument } from '../model/document'
import type {
  PdfLinkAction,
  PdfLinkBoxMm,
  PdfLinkHotspot,
  PdfLinkStyle,
  PdfLinkView,
} from '../model/link'
import {
  markupDefaultLinkLook,
  markupDefaultStyle,
  rememberLinkLook,
  rememberMarkupStyle,
} from '../settings/markup-defaults'
import {
  appMarkupAuthor,
  type PdfHostedTool,
  type PdfMarkupAuthorPort,
  resolveMarkupAuthor,
} from '../tools/common'
import { PDF_LINK_TOOL, type PdfLinkRequest, withLinkRequests } from '../tools/link'
import { storedPageViews, storedPageViewsOf } from '../drawing-index/callout-reading'
import type { SheetStore } from '../store/types'
import { createSheetFileSource, type SheetRegister } from '../project/sheet-file-source'
import { linkBackEntry, type PdfLinkBackEntry, popLinkBack, pushLinkBack } from './back-stack'
import { addLinkMutation, linkMarkup, newLinkMarkup, setLinkActionMutation } from './commands'
import type {
  PdfLinkCurrentView,
  PdfLinkDraft,
  PdfLinkLibraryEntry,
  PdfLinkTargetPage,
} from './dialog-model'
import { draftWithDrawnRegion, storedPdfPages } from './dialog-model'
import { type PdfLinkLibraryPort, PdfLinkDialog, PdfLocateFileDialog } from './link-dialog'
import {
  linkTargetText,
  type PdfLinkFiles,
  type PdfLinkRegister,
  relocatedLinkAction,
  resolveLinkAction,
  withLinkRelativePath,
} from './targets'

/** A place to show: a document's page by id, or by label then index, at a view or fitted. */
export interface PdfLinkPlace {
  documentId: string
  pageId?: string
  pageLabel?: string
  pageIndex?: number
  view: PdfLinkView | null
  /** A region fitted to the pane and flashed on arrival (LK6, LK9, Q3); page mm. */
  region?: PdfLinkBoxMm
}

/** Documents as files (desktop, `platform.documentFiles` and `platform.files`). */
export interface PdfLinkFilesHost extends PdfLinkFiles {
  /**
   * Opens the file at `path` as Open file does (`documentFiles.openPaths`); `place`: what to show once
   * its document is the active tab (the target's id is known), else null.
   */
  openPath(path: string, place: PdfLinkPlace | null): void
  /**
   * Locate file…: asks for a PDF or `.auxx` file (`files.pickFiles`) and opens it through
   * `documentFiles`; the document it opened as, or null when cancelled or none opened.
   */
  locate(fileName: string): Promise<PdfLinkLibraryEntry | null>
}

/** A hotspot the link dialog makes a link of: drawn with the Link tool, or given by a caller. */
export interface PdfLinkCreateRequest {
  documentId: string
  pageId: string
  hotspot: PdfLinkHotspot
  /** The style and look of the link (the Link tool's bar, LK11); absent: the remembered one. */
  look?: PdfLinkStyle
}

/** What the hook needs of the app. */
export interface PdfLinksHost {
  /** An open document by id (the session's). */
  document(documentId: string): PdfDocument | null
  /** The library's PDFs outside Trash (`LibraryStore.listLibrary`). */
  listLibrary(): Promise<PdfLinkLibraryEntry[]>
  /** A stored PDF document's body (`LibraryStore.readPdf`). */
  readStoredPdf(documentId: string): Promise<unknown>
  /** The active tab's document, page and view now; null with no pages tab. */
  currentPlace(): PdfLinkBackEntry | null
  /** Shows a place: the page of the active tab, or another document's tab opened or switched to. */
  show(place: PdfLinkPlace): void
  /**
   * Shows a place in a new tab where the host can (a project's sheet, STB4); false when it does
   * not take it (shown with `show`). Absent: never.
   */
  showInNewTab?(place: PdfLinkPlace): boolean
  /** Runs one command on a document; returns its refusal, or null. */
  run(documentId: string, mutate: HistoryMutation<PdfDocument>): string | null
  /** Opens a URL (already checked: http, https or mailto). */
  openUrl(url: string): void
  /** Tells a refusal (a toast). */
  refused(message: string): void
  /** Puts text on the clipboard (Copy link target). */
  copyText(text: string): void
  /** Desktop: documents as files; absent or null on the web. */
  files?: PdfLinkFilesHost | null
  author?: PdfMarkupAuthorPort
  /**
   * Draw region in the link dialog (LK9): starts the Link tool (its rectangle is the region) and
   * ends it; absent: Draw region is not offered.
   */
  regionTool?: { start(): void; end(): void }
  /** Tells what to do next (a toast). */
  notify?(message: string): void
  /**
   * The register `documentId` belongs to (links follow sheets); absent: read through the platform's
   * library when there is one (`createSheetFileSource(...).registerOfDocument`).
   */
  register?(documentId: string): Promise<SheetRegister | null>
  /**
   * The sheet store of an open document (Pick view reads a page's views from its own file's index,
   * a project tab's sheet file); absent or null: the document's own index.
   */
  store?(
    documentId: string,
  ): Pick<SheetStore, 'indexDocumentOf' | 'resolve' | 'refOf' | 'indexKeyOf'> | null
}

/** How long a document's register read for following is kept (ms). */
const REGISTER_KEPT_MS = 5000

/** A link target that cannot be found, shown in the action bar. */
export interface PdfLinkMissing {
  documentId: string
  markupId: string
  message: string
  /** Locate file… can repair it (a document target). */
  locate: boolean
  fileName: string
}

type LinkDialog =
  | {
      mode: 'create'
      documentId: string
      pageId: string
      hotspot: PdfLinkHotspot
      look?: PdfLinkStyle
    }
  | { mode: 'edit'; documentId: string; markupId: string }
  | { mode: 'locate'; documentId: string; markupId: string; fileName: string }

/** The link dialog stepped aside while a region is drawn on its target page (LK9). */
interface RegionDraw {
  /** The dialog to open again, with its draft. */
  dialog: Extract<LinkDialog, { mode: 'create' | 'edit' }>
  draft: PdfLinkDraft
  /** The document and page the region is drawn on. */
  documentId: string
  pageId: string
  /** Where the user was, shown again after. */
  back: PdfLinkBackEntry | null
  /** The Link tool has been seen running (leaving it then cancels). */
  started: boolean
}

/** Opens a URL in a new browser tab without giving it this page (`noopener`). */
export function openLinkUrl(url: string): void {
  window.open(url, '_blank', 'noopener,noreferrer')
}

export function usePdfLinks(host: PdfLinksHost) {
  const latest = useRef(host)
  latest.current = host
  const [dialog, setDialog] = useState<LinkDialog | null>(null)
  /** The draft a dialog opens with (back from Draw region). */
  const [dialogDraft, setDialogDraft] = useState<PdfLinkDraft | null>(null)
  const regionDraw = useRef<RegionDraw | null>(null)
  const [back, setBack] = useState<PdfLinkBackEntry[]>([])
  const backRef = useRef(back)
  backRef.current = back
  const [missing, setMissing] = useState<PdfLinkMissing | null>(null)
  // The register following reads: the host's, else the platform library's.
  const platformLibrary = usePlatformLibrary()
  const registerSource = useMemo(
    () =>
      platformLibrary ? createSheetFileSource({ library: platformLibrary, storage: null }) : null,
    [platformLibrary],
  )
  const registers = useRef(new Map<string, { at: number; read: Promise<SheetRegister | null> }>())
  /** The register of `documentId` for following, kept `REGISTER_KEPT_MS`; null without one. */
  const registerOf = (documentId: string): Promise<SheetRegister | null> | null => {
    const read = latest.current.register ?? registerSource?.registerOfDocument
    if (!read) return null
    const held = registers.current.get(documentId)
    if (held && Date.now() - held.at < REGISTER_KEPT_MS) return held.read
    const pending = read(documentId).catch(() => null)
    registers.current.set(documentId, { at: Date.now(), read: pending })
    return pending
  }

  // Stable across renders: the dialogs read the library once per opening.
  const library = useMemo<PdfLinkLibraryPort>(
    () => ({
      list: () => latest.current.listLibrary(),
      pages: async (documentId): Promise<PdfLinkTargetPage[]> => {
        const open = latest.current.document(documentId)
        if (open) return open.pages.map((page) => ({ id: page.id, label: page.label }))
        return storedPdfPages(await latest.current.readStoredPdf(documentId))
      },
      views: async (documentId, pageId) => {
        const store = latest.current.store?.(documentId)
        if (store) return storedPageViewsOf(store, { documentId, pageId }).catch(() => null)
        const document =
          latest.current.document(documentId) ??
          ((await latest.current.readStoredPdf(documentId)) as PdfDocument | null)
        if (!document?.pages || !document.source) return null
        return storedPageViews(document, pageId).catch(() => null)
      },
    }),
    [],
  )
  /** Opens the dialog again from a Draw region, with its draft. */
  const finishRegionDraw = (draft: PdfLinkDraft | null) => {
    const pending = regionDraw.current
    if (!pending) return
    regionDraw.current = null
    if (pending.back)
      latest.current.show({
        documentId: pending.back.documentId,
        pageId: pending.back.pageId,
        view: pending.back.view,
      })
    setDialogDraft(draft ?? pending.draft)
    setDialog(pending.dialog)
    latest.current.regionTool?.end()
  }
  /** Draw region (LK9): the dialog steps aside, the target page shows and the Link tool runs. */
  const drawRegion = (
    open: Extract<LinkDialog, { mode: 'create' | 'edit' }>,
    draft: PdfLinkDraft,
  ) => {
    const app = latest.current
    const pageId = draft.kind === 'page' ? draft.pageId : draft.targetPageId
    const documentId = draft.kind === 'page' ? open.documentId : draft.documentId
    if (!pageId || !documentId || !app.regionTool) return
    regionDraw.current = {
      dialog: open,
      draft,
      documentId,
      pageId,
      back: app.currentPlace(),
      started: false,
    }
    setDialog(null)
    setDialogDraft(null)
    app.show({ documentId, pageId, view: null })
    app.regionTool.start()
    app.notify?.('Draw the region the link opens. Esc goes back to the link.')
  }
  /**
   * The app's tool changed: leaving the Link tool while a region is drawn goes back to the dialog
   * without a region.
   */
  const toolChanged = (toolId: string | null) => {
    const pending = regionDraw.current
    if (!pending) return
    if (toolId === PDF_LINK_TOOL.id) pending.started = true
    else if (pending.started) finishRegionDraw(null)
  }
  /** The link dialog for a hotspot on a page of an open document (OK adds the link). */
  const createLink = (request: PdfLinkCreateRequest) => {
    if (!latest.current.document(request.documentId)) return
    setDialogDraft(null)
    setDialog({
      mode: 'create',
      documentId: request.documentId,
      pageId: request.pageId,
      hotspot: structuredClone(request.hotspot),
      ...(request.look ? { look: structuredClone(request.look) } : {}),
    })
  }
  const createRef = useRef(createLink)
  createRef.current = createLink
  const finishRegionDrawRef = useRef(finishRegionDraw)
  finishRegionDrawRef.current = finishRegionDraw
  const tool = useMemo(
    () =>
      withLinkRequests(PDF_LINK_TOOL, (request: PdfLinkRequest) => {
        const documentId = latest.current.currentPlace()?.documentId
        const pending = regionDraw.current
        if (pending) {
          // Draw region (LK9): the rectangle on the target page is the region, not a new link.
          if (documentId !== pending.documentId || request.pageId !== pending.pageId) {
            latest.current.refused('Draw the region on the page the link opens.')
            return
          }
          const box = hotspotBox(request.hotspot)
          finishRegionDrawRef.current(draftWithDrawnRegion(pending.draft, pending.pageId, box))
          return
        }
        if (documentId)
          createRef.current({
            documentId,
            pageId: request.pageId,
            hotspot: request.hotspot,
            ...(request.look ? { look: request.look } : {}),
          })
      }) as unknown as PdfHostedTool<unknown>,
    [],
  )

  const pushCurrent = () => {
    const app = latest.current
    const place = app.currentPlace()
    // A project tab's page is kept by its sheet file, never the tab.
    const entry = place && linkBackEntry(place, app.store?.(place.documentId))
    if (entry) setBack((stack) => pushLinkBack(stack, entry))
  }

  const follow = (documentId: string, markupId: string, newTab = false) => {
    const app = latest.current
    const document = app.document(documentId)
    const link = document && linkMarkup(document, markupId)
    if (!document || !link) return
    setMissing(null)
    const action = link.geometry.action
    const go = (known: ReadonlySet<string>, sheets: SheetRegister | null) => {
      const register: PdfLinkRegister | null = sheets
        ? {
            sheets: sheets.sheets,
            pages: (id) => latest.current.document(id)?.pages ?? null,
          }
        : null
      const target = resolveLinkAction(
        document,
        action,
        { has: (id) => known.has(id) },
        latest.current.files,
        register,
      )
      switch (target.kind) {
        case 'url':
          latest.current.openUrl(target.url)
          return
        case 'missing':
          setMissing({
            documentId,
            markupId,
            message: target.message,
            locate: target.locate,
            fileName: action.kind === 'document' ? action.fileName : '',
          })
          return
        case 'page': {
          const place = {
            documentId: target.documentId,
            pageId: target.pageId,
            view: target.view,
            ...(target.region ? { region: target.region } : {}),
          }
          if (newTab && latest.current.showInNewTab?.(place)) return
          pushCurrent()
          latest.current.show(place)
          return
        }
        case 'path': {
          const files = latest.current.files
          if (!files) return
          pushCurrent()
          files.openPath(
            target.path,
            target.documentId
              ? {
                  documentId: target.documentId,
                  ...(target.pageLabel !== undefined ? { pageLabel: target.pageLabel } : {}),
                  ...(target.pageIndex !== undefined ? { pageIndex: target.pageIndex } : {}),
                  view: null,
                  ...(target.region ? { region: target.region } : {}),
                }
              : null,
          )
          return
        }
        case 'document':
          pushCurrent()
          latest.current.show({
            documentId: target.documentId,
            ...(target.pageLabel !== undefined ? { pageLabel: target.pageLabel } : {}),
            ...(target.pageIndex !== undefined ? { pageIndex: target.pageIndex } : {}),
            view: null,
            ...(target.region ? { region: target.region } : {}),
          })
          return
      }
    }
    // Only a document target needs the library, and a register only a page or document link
    // (both read asynchronously).
    const needsLibrary =
      action.kind === 'document' && !!action.documentId && action.documentId !== documentId
    const register = action.kind === 'url' ? null : registerOf(documentId)
    if (!needsLibrary && !register) {
      go(new Set(), null)
      return
    }
    void Promise.all([
      needsLibrary
        ? app.listLibrary().then(
            (entries) => new Set(entries.map((entry) => entry.id)),
            () => new Set<string>(),
          )
        : new Set<string>(),
      register ?? null,
    ]).then(([known, sheets]) => go(known, sheets))
  }

  /** Shows `place` as a followed link's target, with the current place on the Back stack. */
  const jump = (place: PdfLinkPlace) => {
    setMissing(null)
    pushCurrent()
    latest.current.show(place)
  }

  const goBack = () => {
    const popped = popLinkBack(backRef.current)
    if (!popped) return
    setBack(popped.rest)
    setMissing(null)
    latest.current.show({
      documentId: popped.entry.documentId,
      pageId: popped.entry.pageId,
      view: popped.entry.view,
    })
  }

  const editLink = (documentId: string, markupId: string) => {
    const document = latest.current.document(documentId)
    if (document && linkMarkup(document, markupId)) {
      setDialogDraft(null)
      setDialog({ mode: 'edit', documentId, markupId })
    }
  }

  const copyTarget = (documentId: string, markupId: string) => {
    const document = latest.current.document(documentId)
    const link = document && linkMarkup(document, markupId)
    if (document && link) latest.current.copyText(linkTargetText(document, link.geometry.action))
  }

  /** Points the link's document target at `entry` (Locate file…), then follows it. */
  const relocate = (documentId: string, markupId: string, entry: PdfLinkLibraryEntry) => {
    const app = latest.current
    const document = app.document(documentId)
    const link = document && linkMarkup(document, markupId)
    const action = link?.geometry.action
    if (!link || action?.kind !== 'document') return
    const next = withLinkRelativePath(relocatedLinkAction(action, entry), documentId, app.files)
    const refusal = app.run(documentId, setLinkActionMutation(link.id, next))
    if (refusal) return app.refused(refusal)
    setMissing(null)
    // The repaired link is followed at once, as the click meant.
    follow(documentId, link.id)
  }

  const locate = () => {
    if (!missing?.locate) return
    const files = latest.current.files
    if (files) {
      // Desktop: the system's file picker; the picked file opens as Open file opens it.
      const { documentId, markupId, fileName } = missing
      void files.locate(fileName).then(
        (entry) => {
          if (entry && entry.id !== documentId) relocate(documentId, markupId, entry)
        },
        (error: unknown) =>
          latest.current.refused(error instanceof Error ? error.message : String(error)),
      )
      return
    }
    setDialog({
      mode: 'locate',
      documentId: missing.documentId,
      markupId: missing.markupId,
      fileName: missing.fileName,
    })
  }

  const currentView = (): PdfLinkCurrentView | null => {
    const place = latest.current.currentPlace()
    return place && dialog && place.documentId === dialog.documentId
      ? { pageId: place.pageId, view: place.view }
      : null
  }

  const submitCreate = (
    open: Extract<LinkDialog, { mode: 'create' }>,
    action: PdfLinkAction,
  ): string | null => {
    // The author is asked once (decision 9) while the dialog closes; the link is added after.
    setDialog(null)
    const recorded = withLinkRelativePath(action, open.documentId, latest.current.files)
    // The link's look (LK11): the Link tool's, else the one remembered in this browser; a link
    // added remembers it for the next.
    const look: PdfLinkStyle = open.look ?? {
      ...markupDefaultLinkLook(),
      style: markupDefaultStyle('link'),
    }
    void resolveMarkupAuthor(latest.current.author ?? appMarkupAuthor()).then((author) => {
      const link = newLinkMarkup(
        open.pageId,
        open.hotspot,
        recorded,
        { id: newPdfId(), author, now: new Date().toISOString() },
        look,
      )
      const refusal = latest.current.run(open.documentId, addLinkMutation(link))
      if (refusal) latest.current.refused(refusal)
      else {
        rememberMarkupStyle('link', look.style)
        rememberLinkLook(look)
      }
    })
    return null
  }

  let dialogs: ReactNode = null
  if (dialog) {
    const document = host.document(dialog.documentId)
    if (document && dialog.mode === 'create')
      dialogs = (
        <PdfLinkDialog
          mode="create"
          document={document}
          initial={null}
          currentView={currentView()}
          library={library}
          {...(dialogDraft ? { draft: dialogDraft } : {})}
          {...(host.regionTool
            ? { onDrawRegion: (draft: PdfLinkDraft) => drawRegion(dialog, draft) }
            : {})}
          onSubmit={(action) => submitCreate(dialog, action)}
          onCancel={() => setDialog(null)}
        />
      )
    else if (document && dialog.mode === 'edit') {
      const link = linkMarkup(document, dialog.markupId)
      if (link)
        dialogs = (
          <PdfLinkDialog
            key={dialog.markupId}
            mode="edit"
            document={document}
            initial={link.geometry.action}
            currentView={currentView()}
            library={library}
            {...(dialogDraft ? { draft: dialogDraft } : {})}
            {...(host.regionTool
              ? { onDrawRegion: (draft: PdfLinkDraft) => drawRegion(dialog, draft) }
              : {})}
            onSubmit={(action) => {
              const recorded = withLinkRelativePath(
                action,
                dialog.documentId,
                host.files,
                link.geometry.action,
              )
              const refusal = host.run(dialog.documentId, setLinkActionMutation(link.id, recorded))
              if (!refusal) setDialog(null)
              return refusal
            }}
            onCancel={() => setDialog(null)}
          />
        )
    } else if (document && dialog.mode === 'locate') {
      const link = linkMarkup(document, dialog.markupId)
      const action = link?.geometry.action
      if (link && action?.kind === 'document')
        dialogs = (
          <PdfLocateFileDialog
            library={library}
            excludeId={dialog.documentId}
            fileName={dialog.fileName}
            onCancel={() => setDialog(null)}
            onPick={(entry) => {
              setDialog(null)
              relocate(dialog.documentId, link.id, entry)
            }}
          />
        )
    }
  }

  return {
    tool,
    toolChanged,
    createLink,
    follow,
    copyTarget,
    back: goBack,
    jump,
    canGoBack: back.length > 0,
    editLink,
    missing,
    locate,
    dismissMissing: () => setMissing(null),
    dialogs,
  }
}

/** The action bar's message for a link target that cannot be found, with Locate file…. */
export function PdfLinkMissingStatus({
  missing,
  onLocate,
  onDismiss,
}: {
  missing: PdfLinkMissing
  onLocate: () => void
  onDismiss: () => void
}) {
  return (
    <EditorActionStatus
      aria-label="Link target not found"
      className="pdf-link-missing-status"
      title="Link"
      error={missing.message}
      commands={
        missing.locate ? (
          <ActionBarButton
            label="Locate file…"
            data-testid="pdf-link-locate-file"
            icon={<FileSearch />}
            onClick={onLocate}
          />
        ) : undefined
      }
      cancel={{ label: 'Dismiss', text: 'Dismiss', onClick: onDismiss }}
    />
  )
}

/** The axis-aligned bounds of a drawn hotspot, page mm (a drawn region, LK9). */
function hotspotBox(hotspot: PdfLinkHotspot): PdfLinkBoxMm {
  if (hotspot.shape === 'polygon') {
    const xs = hotspot.points.map((p) => p.x)
    const ys = hotspot.points.map((p) => p.y)
    return {
      minX: Math.min(...xs),
      minY: Math.min(...ys),
      maxX: Math.max(...xs),
      maxY: Math.max(...ys),
    }
  }
  const { center, widthMm, heightMm, rotationDeg } = hotspot.box
  const r = (rotationDeg * Math.PI) / 180
  const hw = (widthMm * Math.abs(Math.cos(r)) + heightMm * Math.abs(Math.sin(r))) / 2
  const hh = (widthMm * Math.abs(Math.sin(r)) + heightMm * Math.abs(Math.cos(r))) / 2
  return { minX: center.x - hw, minY: center.y - hh, maxX: center.x + hw, maxY: center.y + hh }
}
