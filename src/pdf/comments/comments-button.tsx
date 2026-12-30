/**
 * The Inspector header's Comments button (PDF comments plan, C7): a speech bubble with the number
 * of open threads; a click opens the Comments view.
 */
import { MessageSquare } from 'lucide-react'
import { useMemo } from 'react'
import { IconButton } from '../../ui/components/icon-button'
import type { PdfDocument } from '../model/document'
import { openCommentThreadCount } from './threads'

export function PdfCommentsButton({
  document,
  onOpen,
}: {
  document: PdfDocument
  onOpen: () => void
}) {
  const count = useMemo(() => openCommentThreadCount(document), [document])
  return (
    <IconButton
      size="icon-xs"
      label={count ? `Comments (${count} open)` : 'Comments'}
      className="relative"
      data-pdf-comments-button=""
      onClick={onOpen}
    >
      <MessageSquare />
      {count > 0 && (
        <span
          aria-hidden
          className="absolute -top-1 -right-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-info px-0.5 text-[9px] font-medium leading-none text-info-foreground"
        >
          {count > 99 ? '99+' : count}
        </span>
      )}
    </IconButton>
  )
}
