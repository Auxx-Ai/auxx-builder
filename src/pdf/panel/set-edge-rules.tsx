/**
 * The Project panel's Edge rules: the lines ignored as not edges by slab region detection and Fill
 * area (Not an edge, Ignore similar on a page or in the project), each removable, and the PDF layer
 * names whose lines are annotation. Every edit is one step of the project's own history
 * (`stepEdit`), as the other Project panel edits.
 */
import { RotateCcw, Trash2 } from 'lucide-react'
import { SidebarIcon } from '../../ui/icons/sidebar-icon'
import { useEffect, useState } from 'react'
import { PDF_REGION_SYMBOLS } from '../../config/pdf-policy'
import { type ProjectDocument, reviseProjectDocument } from '../../persistence/project-document'
import { Input } from '../../ui/components/input'
import { TreeRow, TreeRowButton } from '../../ui/components/tree-row'
import {
  annotationLayersOf,
  ignoreLabel,
  parseLayerNames,
  withAnnotationLayers,
  withoutIgnore,
} from '../drawing-index/region-edges'
import { Count, countText } from './count'
import { SectionRow } from './section-row'
import { usePdfSidebarSectionOpen } from './sidebar-sections'

export function PdfSetEdgeRules({
  set,
  stepEdit,
  pageName,
}: {
  set: ProjectDocument
  /** Each edit as one undoable step of the project's own history. */
  stepEdit: (label: string, change: (set: ProjectDocument) => ProjectDocument) => void
  /** A page in words, or null when its PDF is not open. */
  pageName: (documentId: string, pageId: string) => string | null
}) {
  const [open, setOpen] = usePdfSidebarSectionOpen('setEdges')
  const ignores = set.regionEdges?.ignores ?? []
  const layers = annotationLayersOf(set.regionEdges)
  const [layerText, setLayerText] = useState(layers.join(', '))
  const layersKey = layers.join(',')
  useEffect(() => setLayerText(layersKey.split(',').join(', ')), [layersKey])
  const saveLayers = () => {
    const names = parseLayerNames(layerText)
    if (names.join(',') === layersKey) return setLayerText(layers.join(', '))
    stepEdit('Annotation layer names', (current) =>
      reviseProjectDocument(current, (draft) => {
        draft.regionEdges = withAnnotationLayers(draft.regionEdges, names)
      }),
    )
  }
  const custom = !!set.regionEdges?.annotationLayers
  return (
    <SectionRow
      sectionId="setEdges"
      label="Edge rules"
      icon={<SidebarIcon id="edge-rule" />}
      open={open}
      onToggle={() => setOpen(!open)}
      description="Lines that slab region detection and Fill area do not take as edges, and the PDF layers read as annotation"
      secondary={
        <Count value={ignores.length} title={countText(ignores.length, 'ignore', 'ignores')} />
      }
    >
      <div role="list" aria-label="Ignored lines" data-testid="pdf-set-edge-rules">
        {ignores.length ? (
          ignores.map((ignore) => {
            const label = ignoreLabel(ignore, pageName)
            return (
              <div role="listitem" key={ignore.id} data-pdf-edge-ignore={ignore.id}>
                <TreeRow
                  compact
                  depth={1}
                  icon={<SidebarIcon id="edge-rule" />}
                  label={<span className="truncate">{label}</span>}
                  ariaLabel={`Ignored: ${label}`}
                  description={ignore.signature ?? undefined}
                  actions={
                    <TreeRowButton
                      variant="destructive"
                      aria-label={`Remove ignore ${label}`}
                      tooltipText="Take these lines as edges again"
                      onClick={() =>
                        stepEdit('Remove ignored lines', (current) =>
                          reviseProjectDocument(current, (draft) => {
                            draft.regionEdges = withoutIgnore(draft.regionEdges, ignore.id)
                          }),
                        )
                      }
                    >
                      <Trash2 />
                    </TreeRowButton>
                  }
                />
              </div>
            )
          })
        ) : (
          <p className="panel-empty">No ignored lines</p>
        )}
      </div>
      <div className="flex items-center gap-1 px-2 py-1 text-xs">
        <label htmlFor="pdf-set-annotation-layers" className="shrink-0 text-muted-foreground">
          Annotation layers
        </label>
        <Input
          id="pdf-set-annotation-layers"
          aria-label="Annotation layer names"
          className="h-7 min-w-0 flex-1"
          title="PDF layers whose names hold one of these are annotation, never edges"
          value={layerText}
          onChange={(event) => setLayerText(event.target.value)}
          onBlur={saveLayers}
          onKeyDown={(event) => {
            if (event.key === 'Enter') saveLayers()
          }}
        />
        {custom && (
          <TreeRowButton
            aria-label="Reset annotation layer names"
            tooltipText={`Back to ${PDF_REGION_SYMBOLS.annotationLayerNames.join(', ')}`}
            onClick={() =>
              stepEdit('Annotation layer names', (current) =>
                reviseProjectDocument(current, (draft) => {
                  draft.regionEdges = withAnnotationLayers(draft.regionEdges, null)
                }),
              )
            }
          >
            <RotateCcw />
          </TreeRowButton>
        )}
      </div>
    </SectionRow>
  )
}
