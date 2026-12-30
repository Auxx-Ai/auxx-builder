/**
 * Set up for a project (as amended by the owner November 4): one dialog of three pages, opened from
 * the shell so the overview, the Summary, the Family dropdown and the first takeoff action reach
 * the same one. Choose lists the company's cost books with a template and the starters, with
 * nothing preselected. A click opens that one's Preview, with Back, whose Apply is one step of the
 * project's history; a starter's book is made only there. Or Create a template from this project,
 * stored on a book.
 *
 * A project with a template goes to its tile instead (`TakeoffSetUpHost`), and the first takeoff
 * action's push has a Not now: a project may stay template-free (WB39).
 */
import { BookOpen, ChevronRight, FilePlus2 } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { sharedSetEditor } from '../persistence/set-editor'
import { useCloudDocumentsHost, usePlatformLibrary } from '../platform/platform-context'
import {
  onTakeoffSetUpRequest,
  openTakeoffTemplateTile,
  type TakeoffSetUpRequest,
} from '../shell/takeoff-setup-request'
import { templateCountsText } from '../shell/takeoff-template-choices'
import { Badge } from './components/badge'
import { Button } from './components/button'
import { DialogNavPage } from './components/dialog-nav'
import { Notice } from './components/notice'
import { EmptySection, Section, SECTION_FLAT } from './components/section'
import { toast } from './components/sonner'
import { ListTooltips } from './components/tooltip'
import { TreeRow } from './components/tree-row'
import { DocumentDialog, DocumentDialogActions, DocumentDialogBody } from './document-dialog-parts'
import { FieldInputAdapter } from './field-input-adapter'
import { FieldPanel, FieldPanelRow } from './field-panel'
import { estimatorDialogFieldPanel } from './field-panel-presets'
import {
  previewPrimaryDisabled,
  STARTER_SOURCE,
  TemplatePreviewBody,
  usePreviewTicks,
  useTemplatePreview,
} from './project-takeoff-templates'
import { ListEmpty, TreeList } from './tree-lists'
import {
  applyStarter,
  applyTemplate,
  type MadeStarterBook,
  makeTemplateFromProject,
  offerKey,
  previewFromProject,
  readStarterPreview,
  readTemplateOffers,
  readTemplatePreview,
  type TemplateOffer,
} from './takeoff-template-steps'

/**
 * A page's frame. The page before it is gone with the element that held the focus, and the dialog's
 * ⌘↵ and keys read only what happens inside the dialog, so the focus comes here.
 */
function PickerPageFrame({ children }: { children: ReactNode }) {
  const frame = useRef<HTMLDivElement | null>(null)
  useEffect(() => frame.current?.focus({ preventScroll: true }), [])
  return (
    <div ref={frame} tabIndex={-1} className="flex min-h-0 flex-col outline-none max-sm:h-full">
      {children}
    </div>
  )
}

function appliedText(name: string, moved: number): string {
  if (!moved) return `Applied ${name}.`
  return `Applied ${name}. ${moved} ${moved === 1 ? 'condition is' : 'conditions are'} in ${moved === 1 ? 'its family' : 'their families'}, with no quantity changed.`
}

/** What the request came for: the words of the dialog, in the crumbs and the first page. */
export type PickerMode = 'set-up' | 'push' | 'add'

const MODE_WORDS: Readonly<
  Record<PickerMode, { title: string; lead: string; cancel: 'Cancel' | 'Not now' }>
> = {
  'set-up': {
    title: 'Set up the takeoff',
    lead: 'Pick a cost book or a starter. Its template stays stored on the book, and this project uses it.',
    cancel: 'Cancel',
  },
  push: {
    title: 'Start from a template',
    lead: 'A template gives this project its tabs, families and pricing.',
    cancel: 'Not now',
  },
  add: {
    title: 'Add a template',
    lead: 'A project takes one template per trade, side by side.',
    cancel: 'Cancel',
  },
}

/** The offers of the library, read once a picker opens. */
function useOffers(projectId: string): readonly TemplateOffer[] | null {
  const library = usePlatformLibrary()
  const [offers, setOffers] = useState<readonly TemplateOffer[] | null>(null)
  useEffect(() => {
    if (!library) return
    let current = true
    void (async () => {
      const entries = await library.listLibrary()
      const project = await sharedSetEditor(library)
        .read(projectId)
        .catch(() => null)
      const ids = entries
        .filter((entry) => entry.kind === 'cost-book' && !entry.trashed)
        .map((entry) => entry.id)
      const read = await readTemplateOffers(ids, project)
      if (current) setOffers(read)
    })().catch(() => current && setOffers([]))
    return () => {
      current = false
    }
  }, [library, projectId])
  return offers
}

function OfferRow({ offer, onOpen }: { offer: TemplateOffer; onOpen(): void }) {
  const counts = offer.counts ? templateCountsText(offer.counts) : undefined
  const told = offer.blocked?.reason ?? offer.trade
  return (
    <TreeRow
      compact
      connector={false}
      icon={offer.kind === 'book' ? <BookOpen /> : <FilePlus2 />}
      title={
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate">{offer.name}</span>
          {offer.blocked ? (
            <Badge>{offer.blocked.badge}</Badge>
          ) : offer.onProject ? (
            <Badge tone="info">On this project</Badge>
          ) : null}
        </span>
      }
      {...(counts ? { secondary: counts } : {})}
      {...(told ? { description: told, descriptionTooltip: true } : {})}
      active={false}
      disabled={!!offer.blocked}
      ariaLabel={[offer.name, counts, offer.blocked?.reason].filter(Boolean).join(', ')}
      rowProps={{ 'data-template-offer': offerKey(offer) }}
      trailing={offer.blocked ? undefined : <ChevronRight className="size-3.5 opacity-60" />}
      onRowClick={onOpen}
    />
  )
}

function OfferSection({
  title,
  secondary,
  offers,
  onOpen,
}: {
  title: string
  secondary?: string
  offers: readonly TemplateOffer[]
  onOpen(offer: TemplateOffer): void
}) {
  if (!offers.length) return null
  return (
    <Section
      title={title}
      {...(secondary ? { secondary } : {})}
      collapsible={false}
      plainTitle
      className={SECTION_FLAT}
    >
      <TreeList
        label={title}
        items={offers}
        getKey={offerKey}
        renderRow={(offer) => <OfferRow offer={offer} onOpen={() => onOpen(offer)} />}
      />
    </Section>
  )
}

/** The list of offers: nothing is picked here, a click opens one's preview. */
function ChoosePage({
  lead,
  cancel,
  offers,
  onOpen,
  onCreate,
  onClose,
}: {
  lead: string
  cancel: string
  offers: readonly TemplateOffer[] | null
  onOpen(offer: TemplateOffer): void
  onCreate(): void
  onClose(): void
}) {
  return (
    <>
      <DocumentDialogBody>
        <div className="flex flex-col gap-3 text-sm" data-testid="takeoff-template-picker">
          <p className="text-muted-foreground">{lead}</p>
          {!offers && <EmptySection loading orientation="horizontal" />}
          {offers && !offers.length && (
            <ListEmpty>There is no cost book with a template.</ListEmpty>
          )}
          <ListTooltips>
            <OfferSection
              title="Company books"
              offers={offers?.filter((entry) => entry.kind === 'book') ?? []}
              onOpen={onOpen}
            />
            <OfferSection
              title="Starters"
              secondary="Each makes a new cost book"
              offers={offers?.filter((entry) => entry.kind === 'starter') ?? []}
              onOpen={onOpen}
            />
          </ListTooltips>
        </div>
      </DocumentDialogBody>
      <DocumentDialogActions
        leadingAction={
          <Button
            variant="ghost"
            size="sm"
            data-testid="takeoff-template-from-project"
            onClick={onCreate}
          >
            Create a template from this project…
          </Button>
        }
        cancelLabel={cancel}
        onCancel={onClose}
      />
    </>
  )
}

/** One offer's preview, mounted per offer opened: its preview, ticks and refusal go with it. */
function PreviewPage({
  projectId,
  offer,
  cancel,
  busy,
  made,
  onBusy,
  onMade,
  onClose,
}: {
  projectId: string
  offer: TemplateOffer
  cancel: string
  busy: boolean
  /** The starter's book made by an earlier try; a second try makes no other. */
  made?: MadeStarterBook
  onBusy(busy: boolean): void
  onMade(made: MadeStarterBook): void
  onClose(): void
}) {
  const cloud = useCloudDocumentsHost()
  const scope = offerKey(offer)
  const { preview, error, setError } = useTemplatePreview(scope, () =>
    offer.kind === 'book'
      ? readTemplatePreview(projectId, offer.bookId)
      : readStarterPreview(projectId, offer.starterId),
  )
  const { ticked, tick } = usePreviewTicks(preview, scope)
  const apply = async () => {
    if (!preview) return
    onBusy(true)
    setError(null)
    const moves = [...ticked]
    let refusal: string | null
    if (offer.kind === 'book') refusal = await applyTemplate(projectId, offer.bookId, moves)
    else {
      const outcome = await applyStarter(projectId, offer.starterId, moves, cloud, made)
      if (outcome.made) onMade(outcome.made)
      refusal = outcome.refusal
    }
    onBusy(false)
    if (refusal) return setError(refusal)
    const moved = preview.matches
      .filter((match) => ticked.has(match.folderId))
      .reduce((sum, match) => sum + match.conditions, 0)
    toast.success(appliedText(offer.name, moved))
    onClose()
  }
  return (
    <>
      <DocumentDialogBody>
        <div className="flex flex-col gap-3 text-sm" data-testid="takeoff-template-preview">
          <TemplatePreviewBody
            facts={{
              source: offer.kind === 'book' ? offer.name : STARTER_SOURCE,
              ...(offer.trade ? { trade: offer.trade } : {}),
              ...(offer.counts ? { contains: templateCountsText(offer.counts) } : {}),
            }}
            preview={preview}
            ticked={ticked}
            onTick={tick}
          />
        </div>
      </DocumentDialogBody>
      <DocumentDialogActions
        error={error ?? preview?.refusal ?? null}
        busy={busy}
        cancelLabel={cancel}
        onCancel={onClose}
        submitLabel={offer.kind === 'book' ? 'Apply template' : 'Create book and apply'}
        submitDisabled={previewPrimaryDisabled(preview, ticked)}
        onSubmit={() => void apply()}
      />
    </>
  )
}

const NEW_BOOK = 'new'

/** Create a template from this project (WB71): what it makes, on which book. */
function CreatePage({
  projectId,
  cancel,
  busy,
  onBusy,
  onClose,
}: {
  projectId: string
  cancel: string
  busy: boolean
  onBusy(busy: boolean): void
  onClose(): void
}) {
  const library = usePlatformLibrary()
  const [books, setBooks] = useState<readonly { id: string; name: string }[]>([])
  const [bookId, setBookId] = useState(NEW_BOOK)
  const [name, setName] = useState('')
  const [trade, setTrade] = useState('')
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof previewFromProject>> | null>(
    null,
  )
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!library) return
    let current = true
    void Promise.all([library.listLibrary(), library.readProject(projectId)]).then(
      ([entries, project]) => {
        if (!current) return
        setName((before) => before || `${project.name} template`)
        setBooks(
          entries
            .filter((entry) => entry.kind === 'cost-book' && !entry.trashed)
            .map(({ id, name: bookName }) => ({ id, name: bookName })),
        )
      },
      () => {},
    )
    return () => {
      current = false
    }
  }, [library, projectId])
  const making = bookId === NEW_BOOK
  useEffect(() => {
    let current = true
    const timer = setTimeout(() => {
      void previewFromProject(projectId, {
        ...(making ? {} : { bookId }),
        bookName: name.trim() || 'the new book',
        ...(trade.trim() ? { trade: trade.trim() } : {}),
      }).then(
        (read) => current && setPreview(read),
        (reason: unknown) => {
          if (current) setError(reason instanceof Error ? reason.message : String(reason))
        },
      )
    }, 200)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [projectId, making, bookId, name, trade])
  const submit = async () => {
    if (making && !name.trim()) return setError('Enter a name for the book.')
    onBusy(true)
    setError(null)
    const outcome = await makeTemplateFromProject(
      projectId,
      making
        ? { newBook: { name: name.trim(), ...(trade.trim() ? { trade: trade.trim() } : {}) } }
        : { bookId },
    )
    onBusy(false)
    if ('refusal' in outcome) return setError(outcome.refusal)
    toast.success(
      outcome.status === 'requested'
        ? `Sent to the editors of ${outcome.bookName}. The book stays as it was until they accept.`
        : `The template is on ${outcome.bookName}, and this project uses it.`,
    )
    onClose()
  }
  return (
    <>
      <DocumentDialogBody>
        <div className="flex flex-col gap-3 text-sm" data-testid="takeoff-template-create">
          <p className="text-muted-foreground">
            Its families become the template’s tabs and families, with the job taken out. It stays
            stored on the book.
          </p>
          <FieldPanel {...estimatorDialogFieldPanel}>
            <FieldPanelRow title="Store on">
              <FieldInputAdapter
                kind="select"
                aria-label="Book"
                value={bookId}
                onValueChange={setBookId}
              >
                <option value={NEW_BOOK}>A new cost book</option>
                {books.map((book) => (
                  <option key={book.id} value={book.id}>
                    {book.name}
                  </option>
                ))}
              </FieldInputAdapter>
            </FieldPanelRow>
            {making && (
              <>
                <FieldPanelRow title="Book name">
                  <FieldInputAdapter
                    aria-label="Book name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                </FieldPanelRow>
                <FieldPanelRow title="Trade">
                  <FieldInputAdapter
                    aria-label="Trade"
                    placeholder="Optional"
                    value={trade}
                    onChange={(event) => setTrade(event.target.value)}
                  />
                </FieldPanelRow>
              </>
            )}
          </FieldPanel>
          {!preview && !error && <EmptySection loading orientation="horizontal" />}
          {preview && !preview.refusal && (
            <p data-testid="takeoff-template-create-preview">
              {`Makes ${preview.tabs} ${preview.tabs === 1 ? 'tab' : 'tabs'}, ${preview.families} ${preview.families === 1 ? 'family' : 'families'} and ${preview.fields} ${preview.fields === 1 ? 'field' : 'fields'}. No quantity changes, and conditions stay in the project.`}
            </p>
          )}
          {preview && preview.leftOut.length > 0 && (
            <Notice tone="neutral" layout="box">
              <span className="block">Stays on the project:</span>
              {preview.leftOut.map((line) => (
                <span key={line} className="mt-1 block text-foreground">
                  {line}
                </span>
              ))}
            </Notice>
          )}
        </div>
      </DocumentDialogBody>
      <DocumentDialogActions
        error={error ?? preview?.refusal ?? null}
        busy={busy}
        cancelLabel={cancel}
        onCancel={onClose}
        submitLabel="Create template"
        submitDisabled={!preview || !!preview.refusal}
        onSubmit={() => void submit()}
      />
    </>
  )
}

type PickerPage = (
  | { name: 'choose' }
  | { name: 'preview'; offer: TemplateOffer }
  | { name: 'create' }
) & {
  /**
   * Which visit this is. A page returned to while it still fades out is the same instance to
   * `DialogNavPages`, so each visit is mounted afresh: Back drops its preview and its ticks.
   */
  visit: number
}

/** The crumbs of a page: the dialog's words, then the offer or Create a template after them. */
function pickerCrumbs(
  mode: PickerMode,
  page: { name: PickerPage['name']; offerName?: string },
  onBack: () => void,
): { label: ReactNode; onClick?: () => void }[] {
  const { title } = MODE_WORDS[mode]
  if (page.name === 'choose') return [{ label: title }]
  return [
    { label: title, onClick: onBack },
    { label: page.name === 'create' ? 'Create a template' : (page.offerName ?? '') },
  ]
}

export function TakeoffTemplatePicker({
  projectId,
  mode,
  onClose,
}: {
  projectId: string
  /** WB81: `push`, the first takeoff action asked, so it reads as a push with a Not now. */
  mode: PickerMode
  onClose(): void
}) {
  const offers = useOffers(projectId)
  const [page, setPage] = useState<PickerPage>({ name: 'choose', visit: 0 })
  const [busy, setBusy] = useState(false)
  // A starter's book made and then refused: Back and a second try make no other.
  const [made, setMade] = useState<Readonly<Record<string, MadeStarterBook>>>({})
  const prompt = mode === 'push'
  // The push with nothing to offer is no push: the action goes on.
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    if (prompt && offers && !offers.length) closeRef.current()
  }, [prompt, offers])
  // The push waits for its offers, so a project with none never sees it flash.
  if (prompt && !offers?.length) return null
  const words = MODE_WORDS[mode]
  const visit = page.visit + 1
  const back = () => setPage({ name: 'choose', visit })
  const offer = page.name === 'preview' ? page.offer : null
  return (
    <DocumentDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={words.title}
      description={words.lead}
      crumbs={pickerCrumbs(
        mode,
        { name: page.name, ...(offer ? { offerName: offer.name } : {}) },
        back,
      )}
      {...(page.name === 'choose' ? {} : { onBack: back })}
      backDisabled={busy}
      page={page.name}
      dismissable={!busy}
    >
      <DialogNavPage value="choose" size="md">
        <PickerPageFrame key={page.visit}>
          <ChoosePage
            lead={words.lead}
            cancel={words.cancel}
            offers={offers}
            onOpen={(picked) => setPage({ name: 'preview', offer: picked, visit })}
            onCreate={() => setPage({ name: 'create', visit })}
            onClose={onClose}
          />
        </PickerPageFrame>
      </DialogNavPage>
      <DialogNavPage value="preview" size="md">
        {offer && (
          <PickerPageFrame key={page.visit}>
            <PreviewPage
              projectId={projectId}
              offer={offer}
              cancel={words.cancel}
              busy={busy}
              {...(offer.kind === 'starter' && made[offer.starterId]
                ? { made: made[offer.starterId] }
                : {})}
              onBusy={setBusy}
              onMade={(book) => {
                if (offer.kind === 'starter')
                  setMade((before) => ({ ...before, [offer.starterId]: book }))
              }}
              onClose={onClose}
            />
          </PickerPageFrame>
        )}
      </DialogNavPage>
      <DialogNavPage value="create" size="md">
        <PickerPageFrame key={page.visit}>
          <CreatePage
            projectId={projectId}
            cancel={words.cancel}
            busy={busy}
            onBusy={setBusy}
            onClose={onClose}
          />
        </PickerPageFrame>
      </DialogNavPage>
    </DocumentDialog>
  )
}

/** Set up as the shell hears it: a project's template as a tile, or for one with none the picker. */
export function TakeoffSetUpHost() {
  const library = usePlatformLibrary()
  const [asked, setAsked] = useState<TakeoffSetUpRequest | null>(null)
  useEffect(() => {
    if (!library) return
    const editor = sharedSetEditor(library)
    return onTakeoffSetUpRequest((request) => {
      if (request.another) return setAsked(request)
      void editor.read(request.projectId).then(
        ({ takeoffTemplates }) => {
          const first = takeoffTemplates?.[0]
          if (!first) return setAsked(request)
          if (!request.prompt) openTakeoffTemplateTile(request.projectId, first.bookId)
          request.onClosed?.()
        },
        () => request.onClosed?.(),
      )
    })
  }, [library])
  if (!asked) return null
  return (
    <TakeoffTemplatePicker
      key={asked.projectId}
      projectId={asked.projectId}
      mode={asked.prompt ? 'push' : asked.another ? 'add' : 'set-up'}
      onClose={() => {
        setAsked(null)
        asked.onClosed?.()
      }}
    />
  )
}
