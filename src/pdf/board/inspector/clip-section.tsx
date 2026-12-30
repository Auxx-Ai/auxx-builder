/**
 * Selected clips in the Inspector: one clip's name and source (its PDF and page, with Go to source)
 * and version; for every selected clip Pinned, zoom, rotation, Show markups and Locked, Mixed where
 * they differ. Each change is one board undo step through the board's edits; a locked clip keeps
 * its name and placement.
 */
import { ExternalLink } from 'lucide-react'
import type { BoardDocument } from '../../../board/document'
import { clampZoom } from '../../../board/geometry'
import type { BoardClip } from '../../../board/model'
import type { HistoryMutation } from '../../../shell/history/document-history'
import { Button } from '../../../ui/components/button'
import { FieldPanelRow } from '../../../ui/field-panel'
import { InspectorSection } from '../../../ui/inspector-section'
import {
  PdfCheckboxField,
  PdfNumberField,
  PdfOutputRow,
  PdfTextField,
} from '../../inspector/fields'
import { findPdfPage } from '../../model/page-versions'
import type { BoardStore } from '../board-store'
import { clipVersionState, pinClipVersions } from '../clip-versions'
import { placeClip, renameItem, setItemsLocked, showClipMarkups } from '../edits'
import { clipFieldStates, clipVersionText } from './board-inspector-model'
import type { BoardInspectorSources } from './board-inspector-sources'
import { runBoardEdit } from './board-line-rows'

export function ClipSection({
  clips,
  store,
  sources,
  onOpenSource,
}: {
  clips: readonly BoardClip[]
  store: BoardStore
  sources: BoardInspectorSources | null
  onOpenSource?(clip: BoardClip): void
}) {
  const states = clipFieldStates(clips)
  const ids = clips.map((clip) => clip.id)
  const one = clips.length === 1 ? clips[0] : null
  /** Every unlocked clip placed anew, one undo step. */
  const place = (
    label: string,
    next: (placement: BoardClip['placement']) => BoardClip['placement'],
  ): string | null => {
    const mutate: HistoryMutation<BoardDocument> = (draft, base) => {
      for (const clip of clips) placeClip(clip.id, next(clip.placement))(draft, base)
    }
    return runBoardEdit(store, mutate, label)
  }
  return (
    <>
      {one && (
        <ClipSourceRows clip={one} store={store} sources={sources} onOpenSource={onOpenSource} />
      )}
      <InspectorSection title="Placement">
        <PdfNumberField
          label="Zoom"
          description="The clip's size on the board against its page (100 %: the page at its paper size)."
          state={states.zoomPercent}
          unit="%"
          min={5}
          max={5000}
          step={5}
          disabled={states.allLocked}
          onCommit={(percent) =>
            place('Clip zoom', (placement) => ({ ...placement, zoom: clampZoom(percent / 100) }))
          }
        />
        <PdfNumberField
          label="Rotation"
          description="Degrees, counterclockwise."
          state={states.rotationDeg}
          unit="°"
          step={15}
          disabled={states.allLocked}
          onCommit={(deg) =>
            place('Clip rotation', (placement) => ({ ...placement, rotationDeg: deg }))
          }
        />
      </InspectorSection>
      <InspectorSection title="Display">
        <PdfCheckboxField
          label="Show markups"
          description="Draw the source page's markups on the clip."
          state={states.showMarkups}
          onCommit={(shown) =>
            runBoardEdit(
              store,
              showClipMarkups(ids, shown),
              shown ? 'Show markups' : 'Hide markups',
            )
          }
        />
        <PdfCheckboxField
          label="Pinned"
          description="Keep the clip on its page version: no Newer version badge, never followed."
          state={states.pinned}
          onCommit={(pinned) =>
            runBoardEdit(
              store,
              pinClipVersions(ids, pinned),
              pinned ? 'Pin version' : 'Unpin version',
            )
          }
        />
        <PdfCheckboxField
          label="Locked"
          description="Locked clips are not moved, turned, zoomed, edited or deleted."
          state={states.locked}
          onCommit={(locked) =>
            runBoardEdit(store, setItemsLocked(ids, locked), locked ? 'Lock' : 'Unlock')
          }
        />
      </InspectorSection>
    </>
  )
}

/** One clip's name, source PDF and page (Go to source), and version. */
function ClipSourceRows({
  clip,
  store,
  sources,
  onOpenSource,
}: {
  clip: BoardClip
  store: BoardStore
  sources: BoardInspectorSources | null
  onOpenSource?(clip: BoardClip): void
}) {
  const source = sources?.resolver.get(clip.source.documentId) ?? null
  const document = source && typeof source !== 'string' ? source.document : null
  const refusal = typeof source === 'string' ? source : null
  const page = document ? findPdfPage(document, clip.source.pageId) : undefined
  return (
    <InspectorSection title="Clip">
      <PdfTextField
        // Another clip selected: its own name, not a draft typed for this one.
        key={clip.id}
        label="Name"
        description="Blank: the view's title or the page label."
        state={{ value: clip.name ?? '', mixed: false }}
        disabled={!!clip.locked}
        onCommit={(name) => runBoardEdit(store, renameItem(clip.id, name), 'Rename clip')}
      />
      <PdfOutputRow label="PDF" value={document ? document.name : (refusal ?? 'Reading…')} />
      <PdfOutputRow
        label="Page"
        value={
          page
            ? `${page.label}${clip.source.viewRef?.title ? ` · ${clip.source.viewRef.title}` : ''}`
            : document
              ? 'Not in the PDF'
              : '—'
        }
      />
      {onOpenSource && (
        <FieldPanelRow title="">
          <Button
            variant="ghost"
            size="xs"
            className="w-full justify-start"
            disabled={!!refusal}
            data-board-inspector-go-to-source=""
            onClick={() => onOpenSource(clip)}
          >
            <ExternalLink />
            Go to source
          </Button>
        </FieldPanelRow>
      )}
      <PdfOutputRow
        label="Version"
        value={clipVersionText(
          clipVersionState(clip, document, sources?.resolver.registerOf?.(clip.source.documentId)),
          document,
        )}
      />
    </InspectorSection>
  )
}
