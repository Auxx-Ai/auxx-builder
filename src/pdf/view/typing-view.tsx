/**
 * Typing a text of the page with a finger: while the editor is open the view shows the text at a
 * size to read, clear of the on-screen keyboard, and goes back after. A sheet fitted to a phone
 * shows its text a few pixels high, and Safari zooms the whole page into a field smaller than 16
 * px. Nothing with a mouse.
 */
import { type ComponentProps, type RefObject, useLayoutEffect, useRef } from 'react'
import { useTouchPointer } from '../../ui/lib/pointer-kind'
import { MM_PER_POINT } from '../../units/paper'
import { PdfTextToolEditor } from '../tools/text'
import type { PdfTextEditRequest } from '../tools/text/shared'
import type { PdfPageViewController } from './page-view'

/** The smallest text typed with a finger, CSS px. */
const TYPING_PX = 17

function TypingView({
  controller,
  request,
}: {
  controller: RefObject<PdfPageViewController | null>
  request: PdfTextEditRequest
}) {
  const touch = useTouchPointer()
  const opened = useRef(request)
  useLayoutEffect(() => {
    const { pageId, at, widthMm, sizePt } = opened.current
    if (!touch || !(sizePt > 0)) return
    const back = controller.current?.showTyping(pageId, at, {
      ...(widthMm === undefined ? {} : { widthMm }),
      minPxPerMm: TYPING_PX / (sizePt * MM_PER_POINT),
    })
    return () => back?.()
  }, [touch, controller])
  return null
}

/** The text editor of a page with its typing view. */
export function PageTextEditor({
  controller,
  ...editor
}: ComponentProps<typeof PdfTextToolEditor> & {
  controller: RefObject<PdfPageViewController | null>
}) {
  return (
    <>
      <TypingView controller={controller} request={editor.request} />
      <PdfTextToolEditor {...editor} />
    </>
  )
}
