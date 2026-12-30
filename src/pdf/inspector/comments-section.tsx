/**
 * The Inspector's Comments section (PDF-2 brief, P2-k; PDF comments plan): one markup's comments
 * (exported as `/IRT` replies) as a chat (`PdfCommentThread`). **Add** in the header shows the
 * composer; with no comments the section is its header only. View all opens the Comments view.
 */
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { Button } from '../../ui/components/button'
import { InspectorSection } from '../../ui/inspector-section'
import { PdfCommentThread } from '../comments/comment-thread'
import type { PdfMarkup } from '../model/markup'
import type { PdfAuthorStore } from '../settings/author'
import type { PdfRunCommand } from './run-command'

export function PdfMarkupCommentsSection({
  markup,
  run,
  author,
  authorStore,
  onViewAll,
}: {
  markup: PdfMarkup
  run: PdfRunCommand
  /** The current author (or Guest). */
  author: string
  authorStore: PdfAuthorStore
  /** Opens the Comments view; absent: no View all. */
  onViewAll?: () => void
}) {
  const [composing, setComposing] = useState(false)
  const count = markup.comments.length
  const hasBody = count > 0 || composing
  return (
    <InspectorSection
      title="Comments"
      secondary={count ? String(count) : undefined}
      fieldPanel={false}
      reveal={composing}
      // With no comments it is its header and Add only: nothing to open or close.
      collapsible={hasBody}
      plainTitle
      actions={
        !markup.locked && (
          <Button variant="ghost" size="xs" onClick={() => setComposing(true)}>
            <Plus />
            Add
          </Button>
        )
      }
    >
      {hasBody && (
        <div className="flex flex-col gap-2 py-2">
          <PdfCommentThread
            markup={markup}
            run={run}
            author={author}
            authorStore={authorStore}
            composing={composing}
            onComposingChange={setComposing}
            autoFocus
          />
          {onViewAll && (
            <Button
              variant="link"
              size="xs"
              className="self-start px-0 text-muted-foreground"
              onClick={onViewAll}
            >
              View all comments
            </Button>
          )}
        </div>
      )}
    </InspectorSection>
  )
}
