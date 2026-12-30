/**
 * The guide editor's entry pane: the selected entry's title, summary, body (the shared rich text
 * field for those who edit, the text shown for everyone else) and images from the asset store, with
 * an `OverrideDot` on the body when the edited layer changed it from the layer below. Writes go
 * through the layer's editor (`GuideLayerEditor`). Moved from the Estimator's guide workspace so
 * the project's view of a guide (PG14) shows entries the same way.
 */
import { ImagePlus, Trash2 } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { GUIDE_ENTRY_KINDS, type GuideEntryKind, type MergedGuideEntry } from '../../guides'
import type { AssetStore } from '../../persistence/asset-store'
import { IconButton } from '../components/icon-button'
import { OverrideDot } from '../components/override-dot'
import { PanelHeader } from '../components/panel-header'
import { toast } from '../components/sonner'
import { GuideKindIcon } from '../guide-kind-icon'
import { markdownToRichText, richTextToMarkdown } from '../../model/markdown-rich-text'
import { RichTextField } from '../rich-text-field'
import { RichTextView } from '../rich-text-view'
import { CommitField } from './guide-inspector'
import { entrySourceLabel, type GuideLayerEditor } from './layer-editor'

/** The icon of each kind of entry (sidebar sections, rows, the entry pane). */
export const GUIDE_KIND_ICONS = Object.fromEntries(
  GUIDE_ENTRY_KINDS.map((kind) => [kind, <GuideKindIcon key={kind} kind={kind} />]),
) as Record<GuideEntryKind, ReactNode>

/** The rich text field's look in the entry pane (the UI's 13 px Inter). */
const BODY_DEFAULTS = {
  family: 'inter' as const,
  sizePt: 10,
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  color: '#000000',
  align: 'left' as const,
  lineSpacing: 1.5,
}

/**
 * The entry pane: the entry's title, summary, body (the shared rich text field for those who edit,
 * the text shown for everyone else) and images from the asset store.
 */
export function GuideEntryView({
  merged,
  editor,
  assets,
  pickImages,
}: {
  merged: MergedGuideEntry
  editor: GuideLayerEditor
  assets: AssetStore
  pickImages(): Promise<File[]>
}) {
  const { entry } = merged
  const { readOnly } = editor
  const own = editor.owns(entry.id)
  const [generation, setGeneration] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const rich = useMemo(() => markdownToRichText(entry.body), [entry.body])
  const bodyChanged = !own && merged.fieldSources.body === editor.layer
  const commitBody = (markdown: string) => {
    if (markdown === entry.body || markdown === richTextToMarkdown(rich)) return
    const refusal = editor.edit(entry.id, { body: markdown }, 'Edit body')
    setError(refusal)
    if (refusal) setGeneration((n) => n + 1)
  }
  const images = entry.images ?? []
  const addImages = async () => {
    const picked = await pickImages()
    if (!picked.length) return
    const added: { assetId: string; caption?: string }[] = []
    for (const file of picked) {
      const ref = await assets.put(await file.arrayBuffer(), file.type || 'image/png')
      added.push({ assetId: ref.id, caption: file.name.replace(/\.[^.]+$/, '') })
    }
    const refusal = editor.edit(entry.id, { images: [...images, ...added] }, 'Add images')
    if (refusal) toast.error(refusal)
  }
  return (
    <div className="flex h-full min-h-0 flex-col" data-guide-entry-view={entry.id}>
      <PanelHeader
        size="sm"
        title={
          <span className="flex items-center gap-2">
            {GUIDE_KIND_ICONS[entry.kind]}
            <span className="truncate">{entry.title}</span>
            <span className="font-normal text-muted-foreground">
              {entry.id} · {entrySourceLabel(merged, editor.layer)}
              {merged.off ? ' · switched off' : ''}
            </span>
          </span>
        }
        actions={
          <IconButton
            size="icon-xs"
            variant="ghost"
            label="Add images"
            disabledReason={readOnly ?? undefined}
            disabled={!!readOnly}
            onClick={() => void addImages()}
          >
            <ImagePlus />
          </IconButton>
        }
      />
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-3 p-4">
          {entry.needsOwner && (
            <p role="note" className="m-0 text-xs text-muted-foreground">
              Placeholder text: this starter entry awaits its author's text.
            </p>
          )}
          <p className="m-0 text-sm text-muted-foreground">{entry.summary || 'No summary.'}</p>
          <section aria-label="Body" className="flex flex-col gap-1">
            <div className="flex items-center gap-2 text-xs text-primary-600">
              Body
              {!own && (
                <OverrideDot
                  state={bodyChanged ? 'all' : 'none'}
                  label="Body"
                  from={editor.from}
                  disabled={!!readOnly}
                  onReset={() => {
                    const refusal = editor.reset(entry.id, ['body'], `Reset body to ${editor.from}`)
                    if (refusal) toast.error(refusal)
                    else setGeneration((n) => n + 1)
                  }}
                />
              )}
            </div>
            {readOnly ? (
              <RichTextView value={rich} aria-label="Entry body" />
            ) : (
              <div className="min-h-24 rounded-md border px-3 py-2 focus-within:border-info">
                <RichTextField
                  key={`${entry.id}:${generation}:${entry.body.length}`}
                  value={rich as never}
                  autoFocus={false}
                  label="Entry body"
                  style={{ fontSize: 13, minHeight: 80, outline: 'none' }}
                  defaults={BODY_DEFAULTS}
                  onChange={() => {}}
                  onCommit={(value) => commitBody(richTextToMarkdown(value))}
                  onCancel={() => setGeneration((n) => n + 1)}
                />
              </div>
            )}
            {error && (
              <span role="alert" className="text-xs text-destructive">
                {error}
              </span>
            )}
          </section>
          {images.length > 0 && (
            <section aria-label="Images" className="grid grid-cols-2 gap-3">
              {images.map((image, index) => (
                <GuideImageView
                  key={`${image.assetId}:${index}`}
                  assetId={image.assetId}
                  caption={image.caption ?? ''}
                  assets={assets}
                  readOnly={readOnly}
                  onCaption={(caption) =>
                    editor.edit(
                      entry.id,
                      {
                        images: images.map((other, at) =>
                          at === index
                            ? { assetId: other.assetId, ...(caption && { caption }) }
                            : other,
                        ),
                      },
                      'Edit caption',
                    )
                  }
                  onRemove={() => {
                    const refusal = editor.edit(
                      entry.id,
                      { images: images.filter((_, at) => at !== index) },
                      'Remove image',
                    )
                    if (refusal) toast.error(refusal)
                  }}
                />
              ))}
            </section>
          )}
        </div>
      </div>
    </div>
  )
}

function GuideImageView({
  assetId,
  caption,
  assets,
  readOnly,
  onCaption,
  onRemove,
}: {
  assetId: string
  caption: string
  assets: AssetStore
  readOnly: string | null
  onCaption(caption: string): string | null
  onRemove(): void
}) {
  const [url, setUrl] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    let live = true
    let made: string | null = null
    void assets.get(assetId).then((blob) => {
      if (!live) return
      if (!blob) setMissing(true)
      else {
        made = URL.createObjectURL(blob)
        setUrl(made)
      }
    })
    return () => {
      live = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [assets, assetId])
  return (
    <figure className="m-0 flex flex-col gap-1 rounded-md border p-2">
      {url ? (
        <img src={url} alt={caption || 'Guide image'} className="max-h-60 w-full object-contain" />
      ) : (
        <div className="flex h-24 items-center justify-center text-xs text-muted-foreground">
          {missing ? 'The image file is not in this browser.' : 'Loading…'}
        </div>
      )}
      <figcaption className="flex items-center gap-1">
        <CommitField
          label="Caption"
          value={caption}
          disabled={!!readOnly}
          placeholder="Caption"
          onCommit={onCaption}
        />
        <IconButton
          size="icon-xs"
          variant="ghost"
          label="Remove image"
          disabledReason={readOnly ?? undefined}
          disabled={!!readOnly}
          onClick={onRemove}
        >
          <Trash2 />
        </IconButton>
      </figcaption>
    </figure>
  )
}
