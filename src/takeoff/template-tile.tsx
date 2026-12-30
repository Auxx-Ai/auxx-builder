/**
 * A book's Takeoff template as a tile of the project: the same editor the cost book's tab shows,
 * labelled company-wide, since it is stored on the book and reaches every project that uses it. It
 * reads the book through the workbook's ports and writes the screen's own edits through them, so
 * nothing here reads a book. A real editor edits; anyone else, on a book with editors, builds a
 * draft here that goes to them as one request (ED8, `template-session.ts`).
 */
import { ArrowLeft, BookOpen, Plus } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Button } from '../ui/components/button'
import { Input } from '../ui/components/input'
import { Notice } from '../ui/components/notice'
import { toast } from '../ui/components/sonner'
import { useConfirm } from '../ui/hooks/use-confirm'
import { takeoffPorts } from './contract/ports'
import type { TakeoffBookTemplate } from './contract/template'
import type { TemplateEdit } from './contract/template-edits'
import type { TemplateBookTable } from './contract/work-item-edits'
import type { EstimateBookEditing } from '../shell/estimate-link'
import { TakeoffTemplateEditor } from './template-editor'
import { useTemplateEditing } from './template-editing'
import { openTakeoffTemplate } from './contract/template-link'
import { createTemplateSession } from './template-session'
import { isWorkbookPorts, type TakeoffWorkbookPorts } from './workbook-ports'

interface TileRead {
  ports: TakeoffWorkbookPorts
  book: TakeoffBookTemplate
  editing: EstimateBookEditing
}

function useTileRead(bookId: string): TileRead | { refusal: string } | null {
  const [read, setRead] = useState<TileRead | { refusal: string } | null>(null)
  useEffect(() => {
    let current = true
    setRead(null)
    void (async () => {
      const ports = await takeoffPorts()
      if (!isWorkbookPorts(ports)) return setRead({ refusal: 'Cost books cannot be read here.' })
      const [book, editing] = await Promise.all([
        ports.book.template(bookId).catch(() => null),
        ports.book.editing(bookId).catch(() => null),
      ])
      if (!current) return
      setRead(
        book && editing
          ? { ports, book, editing }
          : { refusal: 'That cost book could not be read.' },
      )
    })()
    return () => {
      current = false
    }
  }, [bookId])
  return read
}

function TileEditor({
  projectId,
  read: { ports, book, editing },
  onBack,
}: {
  projectId: string
  read: TileRead
  onBack(): void
}) {
  const { bookId, bookName } = book
  const requests = editing.requestsOnly !== null
  const [session] = useState(() =>
    createTemplateSession({
      template: book.template,
      requests,
      write: (edit, note) => ports.book.editTemplate(projectId, bookId, edit, note),
      reread: async () => (await ports.book.template(bookId))?.template ?? null,
      onRefusal: (text) => toast.error(text),
    }),
  )
  const state = useSyncExternalStore(session.subscribe, session.state, session.state)
  useEffect(
    () =>
      ports.templates.subscribe(() => {
        void ports.book.template(bookId).then((read) => read && session.bookMoved(read.template))
      }),
    [ports, bookId, session],
  )
  // A table saved from a work item's panel goes to the book at once (a request of its own where the
  // book takes requests), and the tables and template are read again.
  const [tables, setTables] = useState(editing.tables)
  const saveTable = ports.book.saveTable
    ? async (table: TemplateBookTable, label: string, edit?: TemplateEdit) => {
        const answer = await ports.book.saveTable!(projectId, bookId, table, edit, label).catch(
          (error: unknown) => ({
            refusal: error instanceof Error ? error.message : 'That cost book could not be saved.',
          }),
        )
        if ('refusal' in answer) return answer.refusal
        if (answer.status === 'requested')
          toast.success(
            `Sent to the editors of ${answer.bookName} as a request. The book is unchanged.`,
          )
        const [read, again] = await Promise.all([
          ports.book.template(bookId).catch(() => null),
          ports.book.editing(bookId).catch(() => null),
        ])
        if (read) session.bookMoved(read.template)
        if (again?.tables) setTables(again.tables)
        return null
      }
    : undefined
  const [confirm, ConfirmDialog] = useConfirm()
  const commit = useCallback(
    (edit: Parameters<typeof session.commit>[0]) => session.commit(edit),
    [session],
  )
  const templateEditing = useTemplateEditing({ template: state.template, commit, confirm })
  const [trade, setTrade] = useState(book.trade ?? '')
  const onTrade = (value: string): string | null => {
    if (requests) return 'Only the editors of this book change its trade.'
    setTrade(value.trim())
    void ports.book.setTrade(bookId, value).then((outcome) => {
      if ('refusal' in outcome) toast.error(outcome.refusal)
    })
    return null
  }
  const [note, setNote] = useState('')
  const [sending, setSending] = useState(false)
  const send = async () => {
    setSending(true)
    const outcome = await session.send(note)
    setSending(false)
    if ('refusal' in outcome) return void toast.error(outcome.refusal)
    setNote('')
    toast.success(`Sent to the editors of ${bookName}. The book stays as it was until they accept.`)
  }
  const { changes } = state
  const views = useMemo(() => editing.estimateViews, [editing.estimateViews])
  return (
    <div
      className="flex h-full min-h-0 flex-col bg-background text-sm"
      data-testid="takeoff-template-tile"
    >
      <div className="flex shrink-0 items-center gap-2 border-b px-3 py-1.5">
        <Button variant="ghost" size="xs" data-testid="takeoff-template-back" onClick={onBack}>
          <ArrowLeft size={14} />
          Takeoff
        </Button>
        <p className="min-w-0 flex-1 truncate text-xs" data-testid="takeoff-template-scope">
          <span className="font-medium">Company-wide.</span>{' '}
          <span className="text-muted-foreground">
            {bookName}: changes here reach every project that uses this book.
          </span>
        </p>
        {/* The amber ribbon tab is the book's: here the panel's own rows and menus, and this. */}
        <Button
          variant="ghost"
          size="xs"
          data-testid="takeoff-template-new-tab"
          onClick={templateEditing.commands.newGroup}
        >
          <Plus size={14} />
          New tab
        </Button>
        <Button variant="ghost" size="xs" onClick={() => openTakeoffTemplate(bookId)}>
          <BookOpen size={14} />
          Open the book
        </Button>
      </div>
      {requests ? (
        <Notice tone="neutral" layout="band">
          <span className="flex items-center gap-2" data-testid="takeoff-template-requests">
            <span className="min-w-0 flex-1 truncate">
              {editing.requestsOnly} What you change here goes to them as one request.
            </span>
            <Input
              className="h-6 w-56"
              placeholder="Note to the editors"
              aria-label="Note to the editors"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            <Button
              variant="ghost"
              size="xs"
              disabled={!changes || sending}
              onClick={session.discard}
            >
              Discard
            </Button>
            <Button
              size="xs"
              disabled={!changes}
              loading={sending}
              data-testid="takeoff-template-send"
              onClick={() => void send()}
            >
              {changes ? `Send ${changes} ${changes === 1 ? 'change' : 'changes'}` : 'Send'}
            </Button>
          </span>
        </Notice>
      ) : null}
      <TakeoffTemplateEditor
        template={state.template}
        editing={templateEditing}
        records={editing.records}
        {...(tables ? { tables } : {})}
        {...(saveTable ? { saveTable } : {})}
        {...(trade ? { trade } : {})}
        estimateViews={views}
        commit={commit}
        onTrade={onTrade}
        undo={session.undo}
        redo={session.redo}
      />
      <ConfirmDialog />
    </div>
  )
}

export function TakeoffTemplateTile({
  projectId,
  bookId,
  onBack,
}: {
  projectId: string
  bookId: string
  onBack(): void
}) {
  const read = useTileRead(bookId)
  if (!read) return <p className="px-3 py-2 text-sm text-muted-foreground">Reading the template…</p>
  if ('refusal' in read)
    return (
      <div className="flex flex-col items-start gap-2 p-3 text-sm">
        <p role="alert">{read.refusal}</p>
        <Button variant="ghost" size="xs" onClick={onBack}>
          Takeoff
        </Button>
      </div>
    )
  return <TileEditor key={bookId} projectId={projectId} read={read} onBack={onBack} />
}
