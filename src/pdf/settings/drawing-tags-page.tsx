/**
 * Settings › PDF › Drawing tags (Settings): the aspect list kept for the user
 * (`./drawing-tags.ts`), a page of the PDF's section of the one settings dialog
 * (`PdfSettingsPages`). Each aspect with the title words that name it: a word is removed with its
 * ×, added with the aspect's Add; an aspect is added by name, renamed from its menu, and removed
 * when it is not built in (LG12's stay, their words editable). Reset goes back to the built-in
 * list. In the settings dialog the page edits a draft (`createDrawingTagsDraft`): OK puts it in
 * force for the views the Drawing index reads, Cancel drops it.
 */
import { Plus, RotateCcw, X } from 'lucide-react'
import { useState } from 'react'
import { Button } from '../../ui/components/button'
import { Input } from '../../ui/components/input'
import { RowMenu, RowMenuDelete, RowMenuRename } from '../../ui/row-menu'
import { type AspectDef, GENERAL_ASPECT, isBuiltInAspect } from '../drawing-index/aspects'
import { type DrawingTagsStore, drawingTagsStore } from './drawing-tags'
import { useDrawingTags } from './use-drawing-tags'

export function PdfDrawingTagsPage({ store = drawingTagsStore() }: { store?: DrawingTagsStore }) {
  const list = useDrawingTags(store)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const add = () => {
    const refusal = store.addAspect(draft)
    setError(refusal)
    if (!refusal) setDraft('')
  }
  return (
    <div className="flex min-h-0 shrink flex-col gap-2" data-testid="pdf-drawing-tags">
      <p className="muted text-xs">
        The aspects a view of a level can show, and the title words that name them. The Drawing
        index tags a plan with the aspect its title names, else General. Kept in this browser for
        every project.
      </p>
      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          add()
        }}
      >
        <Input
          aria-label="New aspect name"
          placeholder="New aspect"
          value={draft}
          className="h-8"
          onChange={(event) => {
            setDraft(event.target.value)
            setError(null)
          }}
        />
        <Button type="submit" size="sm" variant="outline" disabled={!draft.trim()}>
          <Plus /> Add
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label="Reset the aspect list"
          onClick={() => {
            store.reset()
            setError(null)
          }}
        >
          <RotateCcw /> Reset
        </Button>
      </form>
      {error && (
        <p role="alert" className="error m-0 text-xs">
          {error}
        </p>
      )}
      <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Aspects">
        {list.map((aspect) => (
          <AspectRow key={aspect.id} aspect={aspect} store={store} onError={setError} />
        ))}
      </ul>
    </div>
  )
}

function AspectRow({
  aspect,
  store,
  onError,
}: {
  aspect: AspectDef
  store: DrawingTagsStore
  onError(error: string | null): void
}) {
  const [word, setWord] = useState('')
  const [renaming, setRenaming] = useState<string | null>(null)
  const general = aspect.id === GENERAL_ASPECT
  const builtIn = isBuiltInAspect(aspect.id)
  const addWord = () => {
    const refusal = store.addWord(aspect.id, word)
    onError(refusal)
    if (!refusal) setWord('')
  }
  return (
    <li
      className="flex flex-col gap-1.5 rounded-lg border border-border p-2"
      aria-label={`Aspect ${aspect.name}`}
      data-aspect={aspect.id}
    >
      <div className="flex items-center gap-2">
        {renaming === null ? (
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{aspect.name}</span>
        ) : (
          <form
            className="flex min-w-0 flex-1 items-center gap-1"
            onSubmit={(event) => {
              event.preventDefault()
              const refusal = store.renameAspect(aspect.id, renaming)
              onError(refusal)
              if (!refusal) setRenaming(null)
            }}
          >
            <Input
              aria-label={`Rename ${aspect.name}`}
              autoFocus
              size="sm"
              value={renaming}
              onChange={(event) => setRenaming(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setRenaming(null)
              }}
            />
            <Button type="submit" size="xs">
              Rename
            </Button>
          </form>
        )}
        {builtIn && <span className="muted text-xs">Built in</span>}
        <RowMenu label={`Aspect actions ${aspect.name}`}>
          <RowMenuRename onSelect={() => setRenaming(aspect.name)} />
          <RowMenuDelete
            label="Remove"
            refusal={() => (builtIn ? 'A built-in aspect cannot be removed; its words can.' : null)}
            onSelect={() => onError(store.removeAspect(aspect.id))}
          />
        </RowMenu>
      </div>
      {general ? (
        <p className="muted m-0 text-xs">Every plan no other aspect’s words name.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-1" aria-label={`Title words of ${aspect.name}`}>
            {aspect.words.length ? (
              aspect.words.map((each) => (
                <Button
                  key={each}
                  size="xs"
                  variant="secondary"
                  aria-label={`Remove “${each}” from ${aspect.name}`}
                  onClick={() => onError(store.removeWord(aspect.id, each))}
                >
                  {each}
                  <X />
                </Button>
              ))
            ) : (
              <span className="muted text-xs">No title words yet.</span>
            )}
          </div>
          <form
            className="flex items-center gap-1"
            onSubmit={(event) => {
              event.preventDefault()
              addWord()
            }}
          >
            <Input
              aria-label={`Add title words to ${aspect.name}`}
              placeholder="Title words (BOT. REINF.)"
              size="sm"
              value={word}
              onChange={(event) => {
                setWord(event.target.value)
                onError(null)
              }}
            />
            <Button type="submit" size="xs" disabled={!word.trim()}>
              <Plus /> Add
            </Button>
          </form>
        </>
      )}
    </li>
  )
}
