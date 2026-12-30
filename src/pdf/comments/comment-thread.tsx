/**
 * One markup's comments as a chat (PDF comments plan, C10, C11): the current author's on the right
 * in the info color, others' on the left with initials, a name and time over each run, a ⋯ menu
 * with Edit and Delete on the current author's own, and the composer (Enter sends). Used by the
 * Inspector's Comments section and by an expanded thread in the Comments view. A locked markup
 * shows its comments only. A comment takes the author's name; without one the author is asked
 * first (decision 9).
 */
import { Ellipsis, Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Button } from '../../ui/components/button'
import { ChatBubble, ChatComposer, ChatSendButton } from '../../ui/components/chat'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import { IconButton } from '../../ui/components/icon-button'
import { cn } from '../../ui/lib/utils'
import {
  addCommentMutation,
  deleteCommentMutation,
  editCommentMutation,
} from '../commands/comments'
import { authorInitials, markupCommentRows, markupCommentRuns } from '../inspector/comments-model'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfMarkup } from '../model/markup'
import type { PdfAuthorStore } from '../settings/author'

export function PdfCommentThread({
  markup,
  run,
  author,
  authorStore,
  composing,
  onComposingChange,
  autoFocus = false,
}: {
  markup: PdfMarkup
  run: PdfRunCommand
  /** The current author (or Guest). */
  author: string
  authorStore: PdfAuthorStore
  /** The composer shows (Add in the section; always in the Comments view). */
  composing: boolean
  /** Escape or leaving an empty composer asks to hide it; absent: it stays. */
  onComposingChange?: (composing: boolean) => void
  autoFocus?: boolean
}) {
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const runs = markupCommentRuns(markupCommentRows(markup, author))
  const locked = markup.locked
  const send = async () => {
    if (!draft.trim()) return
    const name = await authorStore.request()
    const refusal = run(addCommentMutation(markup.id, name, draft))
    setError(refusal)
    if (!refusal) setDraft('')
  }
  const saveEdit = () => {
    if (!editing?.text.trim()) return
    const refusal = run(editCommentMutation(markup.id, editing.id, editing.text, { author }))
    setError(refusal)
    if (!refusal) setEditing(null)
  }
  return (
    <div className="flex flex-col gap-2 text-xs" data-pdf-comment-thread={markup.id}>
      {runs.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label="Comments">
          {runs.map((group) => (
            <li
              key={group.rows[0]!.id}
              className={cn('flex flex-col gap-0.5', group.own ? 'items-end' : 'items-start')}
            >
              <span className="px-1 text-[11px] text-muted-foreground">
                {group.own ? group.time : `${group.author} · ${group.time}`}
              </span>
              <div className={cn('flex w-full items-end gap-1.5', group.own && 'flex-row-reverse')}>
                {!group.own && (
                  <span
                    aria-hidden
                    className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground"
                  >
                    {authorInitials(group.author)}
                  </span>
                )}
                <div
                  className={cn(
                    'flex min-w-0 max-w-[85%] flex-col gap-0.5',
                    group.own ? 'items-end' : 'items-start',
                  )}
                >
                  {group.rows.map((row) =>
                    editing?.id === row.id ? (
                      <ChatComposer
                        key={row.id}
                        className="w-full"
                        label="Comment text"
                        value={editing.text}
                        onValueChange={(text) => setEditing({ ...editing, text })}
                        canSend={!!editing.text.trim()}
                        onSend={saveEdit}
                        rows={2}
                        autoFocus
                        textareaClassName="text-xs"
                        onKeyDown={(event) => {
                          if (event.key !== 'Escape') return
                          event.preventDefault()
                          event.stopPropagation()
                          setEditing(null)
                        }}
                        toolbar={
                          <>
                            <span className="flex-1" />
                            <Button size="xs" variant="ghost" onClick={() => setEditing(null)}>
                              Cancel
                            </Button>
                            <ChatSendButton
                              label="Save"
                              disabled={!editing.text.trim()}
                              onClick={saveEdit}
                            />
                          </>
                        }
                      />
                    ) : (
                      <div
                        key={row.id}
                        className={cn(
                          'group/comment flex max-w-full items-center gap-0.5',
                          row.own && 'flex-row-reverse',
                        )}
                      >
                        <ChatBubble mine={row.own} className="min-w-0" data-pdf-comment={row.id}>
                          {row.text}
                        </ChatBubble>
                        {row.own && !locked && (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <IconButton
                                size="icon-xs"
                                label="Comment actions"
                                className="size-5 shrink-0 opacity-0 transition-opacity group-hover/comment:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100"
                              >
                                <Ellipsis />
                              </IconButton>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem
                                onSelect={() => setEditing({ id: row.id, text: row.text })}
                              >
                                <Pencil />
                                Edit
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                variant="destructive"
                                onSelect={() =>
                                  setError(
                                    run(deleteCommentMutation(markup.id, row.id, { author })),
                                  )
                                }
                              >
                                <Trash2 />
                                Delete
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </div>
                    ),
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {composing && !locked && (
        <ChatComposer
          label="New comment"
          placeholder="Add a comment…"
          value={draft}
          onValueChange={(text) => {
            setDraft(text)
            setError(null)
          }}
          canSend={!!draft.trim()}
          onSend={() => void send()}
          rows={2}
          autoFocus={autoFocus}
          textareaClassName="text-xs"
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || !onComposingChange) return
            event.preventDefault()
            event.stopPropagation()
            if (!draft.trim()) onComposingChange(false)
            else event.currentTarget.blur()
          }}
          toolbar={
            <>
              <span className="flex-1" />
              <ChatSendButton disabled={!draft.trim()} onClick={() => void send()} />
            </>
          }
        />
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  )
}
