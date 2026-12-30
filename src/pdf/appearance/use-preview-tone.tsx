/**
 * The one way a sheet preview reaches the screen in Dim or Dark. A surface passes the preview's URL
 * through `useTonedPreview`, or draws `TonedPreviewImage` for its `<img>`, and colors its box with
 * `usePreviewPaper`. Everything that reads a preview for what it holds (classification, visual
 * search, agent images, export, drag data) keeps reading the original URL.
 *
 * In Original this is the URL itself, the same render, no work. A preview not toned yet shows nothing
 * over its paper: neither a bright picture nor a white box flashes.
 *
 * **Show original colors** belongs to one pane, so only a preview inside that pane
 * (`PreviewAppearanceScope`: the Navigator overlay) follows it. The sidebar, the sheet bar, the
 * pickers and the project's lists belong to no one pane and follow the preference and the theme.
 */
import {
  type ComponentProps,
  createContext,
  type CSSProperties,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react'
import type { PdfReader, PdfRotation } from '../../integrations/pdf'
import { layerVisibilityKey } from '../../integrations/pdf/layers'
import type { PdfEffectiveAppearance } from './appearance'
import { type PreviewPageAnswer, previewToneCache } from './preview-tone-cache'
import { pagePaperColor } from './tone'
import { knownPagePhotos } from './use-page-photos'
import { usePdfEffectiveAppearance } from './use-pdf-appearance'

const PaneShowsOriginal = createContext(false)

/** What is inside follows this pane's Show original colors. */
export function PreviewAppearanceScope(props: {
  showOriginalColors: boolean | undefined
  children: ReactNode
}) {
  return (
    <PaneShowsOriginal.Provider value={!!props.showOriginalColors}>
      {props.children}
    </PaneShowsOriginal.Provider>
  )
}

/** The look of a preview here. */
export function usePreviewAppearance(): PdfEffectiveAppearance {
  return usePdfEffectiveAppearance(useContext(PaneShowsOriginal))
}

/** A box's background in `look`: none in Original, where its own white class stands. */
export function previewPaperStyle(look: PdfEffectiveAppearance): CSSProperties | undefined {
  return look === 'original' ? undefined : { backgroundColor: pagePaperColor(look) }
}

/** The background of a box around a preview, or of what stands in for one. */
export function usePreviewPaper(): CSSProperties | undefined {
  const look = usePreviewAppearance()
  return useMemo(() => previewPaperStyle(look), [look])
}

/** Where a preview comes from, when it is a reader's page: its answer may be known. */
export interface PreviewPageSource {
  reader: PdfReader | null
  sourceIndex: number
  rotation: PdfRotation
  layerVisibility: Readonly<Record<string, boolean>>
}

/** The URL to show for preview `url` in this look; null while its copy is made. */
export function useTonedPreview(url: string | null, source?: PreviewPageSource): string | null {
  const look = usePreviewAppearance()
  const [made, setMade] = useState<{ url: string; look: string; shown: string } | null>(null)
  const page: PreviewPageAnswer | null = useMemo(() => {
    if (look === 'original' || !url || !source?.reader) return null
    const known = knownPagePhotos(
      source.reader,
      source.sourceIndex,
      layerVisibilityKey(source.layerVisibility),
    )
    return known ? { answer: known, rotation: source.rotation } : null
  }, [look, url, source?.reader, source?.sourceIndex, source?.rotation, source?.layerVisibility])
  useEffect(() => {
    if (look === 'original' || !url) return
    if (!previewToneCache.wanted(url, look, !!page)) return
    return previewToneCache.request(url, look, page, (shown) => setMade({ url, look, shown }))
  }, [url, look, page])
  if (look === 'original' || !url) return url
  return (
    previewToneCache.tonedOf(url, look) ??
    (made?.url === url && made.look === look ? made.shown : null)
  )
}

/** An `<img>` of a sheet preview: `src` is the original; nothing is drawn until its copy is made. */
export function TonedPreviewImage({
  src,
  ...image
}: Omit<ComponentProps<'img'>, 'src'> & { src: string }) {
  const look = usePreviewAppearance()
  const shown = useTonedPreview(src)
  return shown ? <img {...image} src={shown} data-preview-look={look} /> : null
}

/** The copies of an original its owner has let go. */
export function forgetTonedPreview(url: string): void {
  previewToneCache.forget(url)
}
