/**
 * Push buttons in fill and adoption (`FA-k`): a button's action as Auxx runs it. An owned button's
 * action is its record's (`PdfFormButton.action`); a file's button carries the action the reader
 * found on its widget (`PdfFormWidget.action`: Reset form, Print, URI, Go to a page of the source),
 * which adoption keeps (`fileButtonAction`) and fill runs as it is.
 *
 * Auxx runs every action itself (`PdfFormButtonRunner`): Reset form is the Document › Reset form
 * command, Print opens the app's print path (Export), Open link opens the address with the app's
 * link handling (http, https and mailto only, as PDF-5's links), Go to page shows the page.
 */
import type { PdfFormWidgetAction } from '../../integrations/pdf'
import { linkTargetPage, safeLinkUrl } from '../links/targets'
import type { PdfPage } from '../model/document'
import type { PdfFormButton, PdfFormButtonAction } from '../model/owned-form'
import type { PdfFormField, PdfFormWidget } from './field-cache'

/** The actions in the order the bar and the Inspector offer them. */
export const FORM_BUTTON_ACTION_KINDS: readonly PdfFormButtonAction['kind'][] = [
  'reset',
  'print',
  'uri',
  'goto',
]

export const FORM_BUTTON_ACTION_LABELS: Readonly<Record<PdfFormButtonAction['kind'], string>> =
  Object.freeze({
    reset: 'Reset form',
    print: 'Print',
    uri: 'Open link',
    goto: 'Go to page',
  })

export const isFormButtonActionKind = (value: unknown): value is PdfFormButtonAction['kind'] =>
  typeof value === 'string' && (FORM_BUTTON_ACTION_KINDS as readonly string[]).includes(value)

/** The action a new button starts with. */
export const DEFAULT_FORM_BUTTON_ACTION: PdfFormButtonAction = Object.freeze({
  kind: 'reset',
}) as PdfFormButtonAction

/** A file widget's action on the document's pages (Go to: the first page of that source page). */
export function fileButtonAction(
  action: PdfFormWidgetAction | undefined,
  pages: readonly Pick<PdfPage, 'id' | 'sourceIndex'>[],
): PdfFormButtonAction | null {
  if (!action) return null
  if (action.kind !== 'goto') return { ...action }
  const page = pages.find((entry) => entry.sourceIndex === action.pageIndex)
  return page ? { kind: 'goto', pageId: page.id } : null
}

const ownedButtons = new WeakMap<PdfFormWidget, PdfFormButton>()

/** Gives an owned form's fill widget its button (the fill index, `owned-fill-index.ts`). */
export function setOwnedFillButton(widget: PdfFormWidget, button: PdfFormButton): void {
  ownedButtons.set(widget, button)
}

/** The button of an owned form's fill widget; undefined for a file's widget. */
export const ownedFillButton = (widget: PdfFormWidget): PdfFormButton | undefined =>
  ownedButtons.get(widget)

/** What a click on the push button `widget` of `field` runs in fill, or null (none, not a button). */
export function fillButtonAction(
  field: Pick<PdfFormField, 'kind'>,
  widget: PdfFormWidget,
  pages: readonly Pick<PdfPage, 'id' | 'sourceIndex'>[],
): PdfFormButtonAction | null {
  if (field.kind !== 'button') return null
  const owned = ownedButtons.get(widget)
  if (owned) return owned.action
  return fileButtonAction(widget.action, pages)
}

/** What runs a button's action (the app's commands). */
export interface PdfFormButtonRunner {
  /** Document › Reset form. */
  resetForm(): void
  /** The app's print path. */
  print(): void
  /** Opens a checked address (`safeLinkUrl`). */
  openUrl(url: string): void
  /** Shows the page. */
  goToPage(pageId: string): void
  /** A message (a refused link, a missing page). */
  refused(message: string): void
}

export const FORM_BUTTON_URL_REFUSED =
  'This button’s address cannot be opened: only http, https and mailto addresses are.'
export const FORM_BUTTON_PAGE_MISSING = 'The page this button opens is no longer in this PDF.'

/** Runs `action` with `runner` (FA28). */
export function runFormButtonAction(
  action: PdfFormButtonAction,
  pages: readonly Pick<PdfPage, 'id'>[],
  runner: PdfFormButtonRunner,
): void {
  switch (action.kind) {
    case 'reset':
      runner.resetForm()
      return
    case 'print':
      runner.print()
      return
    case 'uri': {
      const url = safeLinkUrl(action.uri)
      if (url) runner.openUrl(url)
      else runner.refused(FORM_BUTTON_URL_REFUSED)
      return
    }
    case 'goto':
      if (pages.some((page) => page.id === action.pageId)) runner.goToPage(action.pageId)
      else runner.refused(FORM_BUTTON_PAGE_MISSING)
      return
  }
}

/**
 * The action typed in the bar or the Inspector: `target` is the address (Open link) or the page
 * (Go to page: its label, else its number from 1, PDF-5's link targets). An error message when the
 * target does not name one.
 */
export function formButtonActionFromInput(
  kind: PdfFormButtonAction['kind'],
  target: string,
  pages: readonly Pick<PdfPage, 'id' | 'label'>[],
): PdfFormButtonAction | { error: string } {
  switch (kind) {
    case 'reset':
    case 'print':
      return { kind }
    case 'uri': {
      const url = safeLinkUrl(target)
      return url ? { kind, uri: url } : { error: 'Type the address the button opens.' }
    }
    case 'goto': {
      const typed = target.trim()
      const number = /^\d+$/.test(typed) ? Number(typed) - 1 : undefined
      const pageId = typed
        ? linkTargetPage(pages, {
            pageLabel: typed,
            ...(number !== undefined ? { pageIndex: number } : {}),
          })
        : null
      return pageId ? { kind, pageId } : { error: 'Name the page the button goes to.' }
    }
  }
}

/** The bar's and Inspector's text for an action's target (address, or the page's label). */
export function formButtonActionTarget(
  action: PdfFormButtonAction,
  pages: readonly Pick<PdfPage, 'id' | 'label'>[],
): string {
  if (action.kind === 'uri') return action.uri
  if (action.kind === 'goto') {
    const index = pages.findIndex((page) => page.id === action.pageId)
    if (index < 0) return ''
    return pages[index].label || String(index + 1)
  }
  return ''
}
