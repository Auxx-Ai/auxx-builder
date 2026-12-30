/**
 * The Inspector's Comments view (PDF comments plan): the document's threads (`threads.ts`) grouped
 * by page, with Open/All, a search and an author, type and sort menu. A row click shows the markup
 * on the page, selects it and expands its thread in place (bubbles and the composer). The view
 * stays while markups are selected on the page: one selected markup's thread is expanded and
 * scrolled to, or, without one, a pinned row offers Add. ✓ Done sets the thread's status to
 * Completed and Reopen to None.
 */
import { ownerWindow } from '../../app-windows/owner'
import { Check, ChevronRight, ListFilter, MessageSquare, RotateCcw, Search } from 'lucide-react'
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { ChatBubble } from '../../ui/components/chat'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import { IconButton } from '../../ui/components/icon-button'
import { Input } from '../../ui/components/input'
import { RadioTab, RadioTabItem } from '../../ui/components/radio-tab'
import { EXPAND_ROW_ATTRIBUTE, useExpandScope, useExpandState } from '../../ui/lib/expand/scope'
import { cn } from '../../ui/lib/utils'
import { updateMarkupsMutation } from '../commands/markups'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfDocument } from '../model/document'
import {
  DEFAULT_MARKUP_STATUS_ID,
  defaultMarkupSubject,
  type PdfMarkup,
  type PdfMarkupKind,
} from '../model/markup'
import { type PdfAuthorStore, pdfAuthorStore } from '../settings/author'
import { usePdfAuthor } from '../settings/use-pdf-author'
import { PDF_TYPED_KIND_ICONS } from '../types-dialog/kind-icons'
import { PdfCommentThread } from './comment-thread'
import {
  COMMENT_DONE_STATUS_ID,
  commentFilterChoices,
  commentPageTitle,
  commentThreadsByPage,
  commentTimeText,
  DEFAULT_COMMENT_FILTER,
  filterCommentThreads,
  type PdfCommentFilter,
  type PdfCommentSort,
  type PdfCommentThreadEntry,
  pdfCommentThreads,
  sortCommentThreads,
} from './threads'
import { SearchClearButton } from '../../ui/components/search-clear'

export interface PdfCommentsViewProps {
  document: PdfDocument
  run: PdfRunCommand
  /** The tab's selected markups: one selected markup's thread is expanded. */
  selectedIds: readonly string[]
  /** Markups not drawn now (hidden or isolated out, on a hidden layer): their rows are grey. */
  isHidden: (markup: PdfMarkup) => boolean
  /** A row click: the markup shown on the page (revealed when hidden) and selected. */
  onGoTo: (markupId: string) => void
  authorStore?: PdfAuthorStore
  /** Over the filter row, sticky with it at the top of the panel (the breadcrumb). */
  header?: ReactNode
  /** View only: the list's controls are off (the header stays usable). */
  readOnly?: boolean
}

const kindIcon = (kind: PdfMarkupKind) =>
  (PDF_TYPED_KIND_ICONS as Partial<Record<PdfMarkupKind, typeof MessageSquare>>)[kind] ??
  MessageSquare

export function PdfCommentsView({
  document,
  run,
  selectedIds,
  isHidden,
  onGoTo,
  authorStore = pdfAuthorStore(),
  header,
  readOnly = false,
}: PdfCommentsViewProps) {
  const { name: savedAuthor } = usePdfAuthor(authorStore)
  const author = savedAuthor ?? authorStore.current()
  const [filter, setFilter] = useState<PdfCommentFilter>(DEFAULT_COMMENT_FILTER)
  const [sort, setSort] = useState<PdfCommentSort>('position')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const list = useRef<HTMLDivElement>(null)
  // Pages collapsed in the list (session only); the sticky head's height places the page titles.
  const pages = useExpandState()
  const collapsed = pages.ids
  const head = useRef<HTMLDivElement>(null)
  const [headHeight, setHeadHeight] = useState(0)
  useLayoutEffect(() => {
    const node = head.current
    if (!node) return
    const measure = () => setHeadHeight(node.offsetHeight)
    measure()
    const observer = new (ownerWindow(node).ResizeObserver)(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const togglePage = pages.toggle
  const openPage = pages.setOpen
  const all = useMemo(() => pdfCommentThreads(document), [document])
  const choices = useMemo(() => commentFilterChoices(all), [all])
  const shown = useMemo(
    () => sortCommentThreads(filterCommentThreads(all, filter), sort),
    [all, filter, sort],
  )
  const markupOf = (id: string) => document.records.markups.find((markup) => markup.id === id)
  const doneKnown = document.markupStatuses.some((status) => status.id === COMMENT_DONE_STATUS_ID)

  // One markup selected on the page: its thread opens and comes into view.
  const selectedId = selectedIds.length === 1 ? selectedIds[0]! : null
  const selectedPageId = selectedId
    ? all.find((thread) => thread.markupId === selectedId)?.pageId
    : undefined
  useEffect(() => {
    if (!selectedId) return
    setExpandedId(selectedId)
    // A selected markup's page opens (its row then scrolls into view after the render).
    if (selectedPageId) openPage(selectedPageId, true)
    const row = list.current?.querySelector(`[data-comment-thread-row="${CSS.escape(selectedId)}"]`)
    row?.scrollIntoView({ block: 'nearest' })
  }, [selectedId, selectedPageId, openPage])
  const selectedMarkup = selectedId ? markupOf(selectedId) : undefined
  const pinned =
    selectedMarkup &&
    selectedMarkup.kind !== 'text-box' &&
    selectedMarkup.kind !== 'callout' &&
    !all.some((thread) => thread.markupId === selectedMarkup.id)
      ? selectedMarkup
      : null

  const setStatus = (markupId: string, statusId: string) =>
    setError(run(updateMarkupsMutation([markupId], { statusId })))

  const open = (thread: PdfCommentThreadEntry) => {
    setExpandedId(thread.markupId)
    onGoTo(thread.markupId)
  }

  // ↑/↓ between the rows (Enter is the row's own click).
  const onListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const target = event.target as HTMLElement
    if (!target.matches('[data-comment-thread-button]')) return
    const rows = [
      ...(list.current?.querySelectorAll<HTMLElement>('[data-comment-thread-button]') ?? []),
    ]
    const next = rows[rows.indexOf(target) + (event.key === 'ArrowDown' ? 1 : -1)]
    if (!next) return
    event.preventDefault()
    next.focus()
  }

  const now = Date.now()
  const filtered = filter.authors.length > 0 || filter.kinds.length > 0 || sort !== 'position'
  const groups =
    sort === 'position'
      ? commentThreadsByPage(shown)
      : [{ pageId: '', pageIndex: -1, threads: shown }]
  // The expand and collapse keys: the pages of the list (none when sorted by date, with no pages).
  const expandScope = useExpandScope({
    nodes: () =>
      groups.flatMap((group) =>
        group.pageIndex >= 0
          ? [
              {
                id: group.pageId,
                parentId: null,
                hasChildren: group.threads.length > 0,
                open: pages.isOpen(group.pageId),
              },
            ]
          : [],
      ),
    apply: pages.apply,
  })

  return (
    <div className="flex flex-col text-xs" data-pdf-comments-view="">
      <div ref={head} className="sticky top-0 z-20 bg-background" data-comments-head="">
        {header}
        <div className="flex items-center gap-1 border-b px-2 py-1.5">
          <RadioTab
            size="xs"
            aria-label="Show"
            value={filter.show}
            onValueChange={(value) => setFilter({ ...filter, show: value as 'open' | 'all' })}
          >
            <RadioTabItem value="open" className="w-auto px-2">
              Open
            </RadioTabItem>
            <RadioTabItem value="all" className="w-auto px-2">
              All
            </RadioTabItem>
          </RadioTab>
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-1.5 size-3 -translate-y-1/2 text-muted-foreground" />
            <Input
              size="sm"
              aria-label="Search comments"
              placeholder="Search"
              className="h-6 pr-7 pl-5 text-xs"
              value={filter.query}
              onChange={(event) => setFilter({ ...filter, query: event.target.value })}
            />
            <SearchClearButton value={filter.query} floating />
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton
                size="icon-xs"
                label="Filter and sort comments"
                className={cn(filtered && 'text-info')}
              >
                <ListFilter />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-48">
              <DropdownMenuLabel className="text-xs text-muted-foreground">Sort</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={sort}
                onValueChange={(value) => setSort(value as PdfCommentSort)}
              >
                <DropdownMenuRadioItem value="position">By page</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="newest">Newest first</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              {sort === 'position' && groups.length > 1 && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() =>
                      pages.apply({ open: [], close: groups.map((group) => group.pageId) })
                    }
                  >
                    Collapse all pages
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={pages.clear}>Expand all pages</DropdownMenuItem>
                </>
              )}
              {choices.authors.length > 1 && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className="text-xs text-muted-foreground">
                    Author
                  </DropdownMenuLabel>
                  {choices.authors.map((name) => (
                    <DropdownMenuCheckboxItem
                      key={name}
                      checked={filter.authors.includes(name)}
                      onSelect={(event) => event.preventDefault()}
                      onCheckedChange={(checked) =>
                        setFilter({
                          ...filter,
                          authors: checked
                            ? [...filter.authors, name]
                            : filter.authors.filter((item) => item !== name),
                        })
                      }
                    >
                      {name}
                    </DropdownMenuCheckboxItem>
                  ))}
                </>
              )}
              {choices.kinds.length > 1 && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className="text-xs text-muted-foreground">
                    Type
                  </DropdownMenuLabel>
                  {choices.kinds.map((kind) => (
                    <DropdownMenuCheckboxItem
                      key={kind}
                      checked={filter.kinds.includes(kind)}
                      onSelect={(event) => event.preventDefault()}
                      onCheckedChange={(checked) =>
                        setFilter({
                          ...filter,
                          kinds: checked
                            ? [...filter.kinds, kind]
                            : filter.kinds.filter((item) => item !== kind),
                        })
                      }
                    >
                      {defaultMarkupSubject(kind)}
                    </DropdownMenuCheckboxItem>
                  ))}
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* View only: a disabled fieldset turns off the list's controls at once. */}
      <fieldset disabled={readOnly} data-view-only={readOnly ? '' : undefined} className="contents">
        {error && (
          <p role="alert" className="error px-3 pt-2">
            {error}
          </p>
        )}

        {pinned && (
          <div
            className="flex flex-col gap-2 border-b bg-muted/40 px-3 py-2"
            data-comment-pinned=""
          >
            <p className="text-muted-foreground">{`${pinned.subject} has no comments`}</p>
            <PdfCommentThread
              key={pinned.id}
              markup={pinned}
              run={run}
              author={author}
              authorStore={authorStore}
              composing
            />
          </div>
        )}

        <div ref={list} className="flex flex-col" onKeyDown={onListKeyDown} {...expandScope}>
          {shown.length === 0 && (
            <p className="panel-empty px-3 py-4">
              {all.length === 0
                ? 'No comments yet. Add a note (TN) or comment on a markup.'
                : filter.show === 'open' && !filter.query && !filtered
                  ? 'Every comment is done.'
                  : 'No comments match.'}
            </p>
          )}
          {groups.map((group) => (
            <div
              role="group"
              key={group.pageId || 'all'}
              aria-label={
                group.pageIndex >= 0 ? commentPageTitle(document, group.pageIndex) : 'Comments'
              }
            >
              {group.pageIndex >= 0 && (
                <div
                  role="heading"
                  aria-level={3}
                  className="sticky z-10 border-b bg-background font-medium"
                  style={{ top: headHeight }}
                >
                  <button
                    type="button"
                    aria-expanded={!collapsed.has(group.pageId)}
                    {...(group.threads.length > 0 ? { [EXPAND_ROW_ATTRIBUTE]: group.pageId } : {})}
                    className="flex w-full items-center gap-1 px-2 py-1 text-left hover:bg-muted/60"
                    onClick={() => togglePage(group.pageId)}
                  >
                    <ChevronRight
                      aria-hidden
                      className={cn(
                        'size-3.5 shrink-0 text-muted-foreground transition-transform',
                        !collapsed.has(group.pageId) && 'rotate-90',
                      )}
                    />
                    {commentPageTitle(document, group.pageIndex)}
                    <span className="font-normal text-muted-foreground">
                      {group.threads.length}
                    </span>
                  </button>
                </div>
              )}
              {!(group.pageIndex >= 0 && collapsed.has(group.pageId)) &&
                group.threads.map((thread) => {
                  const markup = markupOf(thread.markupId)
                  if (!markup) return null
                  const Icon = kindIcon(thread.kind)
                  const expanded = expandedId === thread.markupId
                  const selected = selectedIds.includes(thread.markupId)
                  const hidden = isHidden(markup)
                  const preview = thread.note ?? thread.latest?.text ?? ''
                  return (
                    <div
                      key={thread.markupId}
                      data-comment-thread-row={thread.markupId}
                      data-selected={selected ? '' : undefined}
                      className={cn(
                        'group/thread border-b',
                        selected && 'bg-info/10',
                        hidden && 'opacity-50',
                      )}
                    >
                      <div className="flex items-start gap-2 px-3 py-2">
                        <button
                          type="button"
                          data-comment-thread-button=""
                          aria-expanded={expanded}
                          className="flex min-w-0 flex-1 items-start gap-2 text-left outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring rounded-sm"
                          onClick={() =>
                            expanded && selected ? setExpandedId(null) : open(thread)
                          }
                        >
                          <Icon
                            aria-hidden
                            className="mt-0.5 size-3.5 shrink-0"
                            style={{ color: thread.color ?? undefined }}
                          />
                          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="flex min-w-0 items-center gap-1">
                              <span className="truncate font-medium">{thread.author}</span>
                              <span className="shrink-0 text-muted-foreground">
                                {commentTimeText(thread.activityAt, now)}
                              </span>
                              {sort !== 'position' && (
                                <span className="truncate text-muted-foreground">
                                  · {commentPageTitle(document, thread.pageIndex)}
                                </span>
                              )}
                              {!thread.open && (
                                <span className="ml-auto shrink-0 rounded bg-muted px-1 text-[10px] text-muted-foreground">
                                  {document.markupStatuses.find((s) => s.id === thread.statusId)
                                    ?.name ?? 'Done'}
                                </span>
                              )}
                            </span>
                            {!expanded && (
                              <span className="line-clamp-2 break-words text-foreground/80">
                                {preview || thread.subject}
                              </span>
                            )}
                            {!expanded && thread.replies > 0 && (
                              <span className="flex items-center gap-1 text-muted-foreground">
                                <MessageSquare aria-hidden className="size-3" />
                                {thread.replies === 1 ? '1 reply' : `${thread.replies} replies`}
                              </span>
                            )}
                          </span>
                        </button>
                        {!markup.locked &&
                          (thread.open ? (
                            doneKnown && (
                              <IconButton
                                size="icon-xs"
                                label="Done"
                                className="size-5 shrink-0 opacity-0 transition-opacity group-hover/thread:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                                onClick={() => setStatus(thread.markupId, COMMENT_DONE_STATUS_ID)}
                              >
                                <Check />
                              </IconButton>
                            )
                          ) : (
                            <IconButton
                              size="icon-xs"
                              label="Reopen"
                              className="size-5 shrink-0 opacity-0 transition-opacity group-hover/thread:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                              onClick={() => setStatus(thread.markupId, DEFAULT_MARKUP_STATUS_ID)}
                            >
                              <RotateCcw />
                            </IconButton>
                          ))}
                      </div>
                      {expanded && (
                        <div className="flex flex-col gap-2 px-3 pb-3">
                          {thread.note !== null && (
                            <div
                              className={cn(
                                'flex flex-col gap-0.5',
                                thread.author === author ? 'items-end' : 'items-start',
                              )}
                            >
                              <ChatBubble
                                mine={thread.author === author}
                                className="max-w-[85%]"
                                data-comment-note=""
                              >
                                {thread.note}
                              </ChatBubble>
                            </div>
                          )}
                          <PdfCommentThread
                            key={thread.markupId}
                            markup={markup}
                            run={run}
                            author={author}
                            authorStore={authorStore}
                            composing
                          />
                        </div>
                      )}
                    </div>
                  )
                })}
            </div>
          ))}
        </div>
      </fieldset>
    </div>
  )
}
