/**
 * Clip plan: a PDF, a zone of one of its zone sets and a margin; Place adds the plan clipped to the
 * zone grown by the margin (`zoneClipRegion`) to the board. **Draw a polygon** instead opens the
 * PDF on the zone's page with the Clip tool in its polygon shape, sending the region to this board.
 */
import { Loader2, PenTool } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '../../ui/components/button'
import { Dialog, DialogContent, DialogFooter } from '../../ui/components/dialog'
import { DialogNav } from '../../ui/components/dialog-nav'
import { Kbd } from '../../ui/components/kbd'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import type { PdfDisplayUnits } from '../app/format'
import { boardLengthFromUnits, boardLengthInUnits } from './board-units'
import { CLIP_PLAN, type ClipPlanZone } from './clip-plan'

export interface ClipPlanDialogProps {
  open: boolean
  /** The library's PDFs, those the board shows first. */
  listPdfs(): Promise<{ id: string; name: string }[]>
  /** The zones of a PDF, or why they cannot be read. */
  zonesOf(documentId: string): Promise<ClipPlanZone[] | string>
  /** Places the clip; resolves with an error message, or null once placed. */
  onPlace(input: {
    documentId: string
    zone: ClipPlanZone
    marginMm: number
  }): Promise<string | null>
  /** The PDF opened with the Clip tool's polygon, for this board. */
  onDrawPolygon(documentId: string, pageId: string | null): void
  onCancel(): void
  /** The board's display units (BA10): the margin is shown and typed in them; absent: mm. */
  units?: PdfDisplayUnits
}

export function ClipPlanDialog(props: ClipPlanDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && props.onCancel()}>
      <DialogContent position="tc" innerClassName="p-0">
        <DialogNav
          title="Clip plan"
          description="A plan clipped to a zone of a zone set with a margin, or to a polygon you draw."
          crumbs={[{ label: 'Clip plan' }]}
        />
        {props.open && <ClipPlanContents {...props} />}
      </DialogContent>
    </Dialog>
  )
}

function ClipPlanContents(props: ClipPlanDialogProps) {
  const [pdfs, setPdfs] = useState<{ id: string; name: string }[] | null>(null)
  const [documentId, setDocumentId] = useState('')
  const [zones, setZones] = useState<ClipPlanZone[] | string | null>(null)
  const [zoneId, setZoneId] = useState('')
  const units = props.units ?? 'mm'
  // Kept in mm; shown and typed in the board's units.
  const [margin, setMargin] = useState<number>(CLIP_PLAN.defaultMarginMm)
  const [working, setWorking] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void props.listPdfs().then(
      (list) => {
        if (!live) return
        setPdfs(list)
        setDocumentId((current) => current || list[0]?.id || '')
      },
      () => live && setPdfs([]),
    )
    return () => {
      live = false
    }
  }, [])
  useEffect(() => {
    if (!documentId) return
    let live = true
    setZones(null)
    void props.zonesOf(documentId).then(
      (read) => {
        if (!live) return
        setZones(read)
        setZoneId(typeof read === 'string' ? '' : (read[0]?.zoneId ?? ''))
      },
      () => live && setZones('This PDF cannot be read.'),
    )
    return () => {
      live = false
    }
  }, [documentId])
  const list = typeof zones === 'string' || !zones ? [] : zones
  const zone = list.find((item) => item.zoneId === zoneId) ?? null
  const place = async () => {
    if (!zone || working) return
    setWorking(true)
    setFailure(null)
    const message = await props.onPlace({ documentId, zone, marginMm: margin })
    setWorking(false)
    if (message) setFailure(message)
  }
  const note = !documentId
    ? null
    : zones === null
      ? 'Reading zones…'
      : typeof zones === 'string'
        ? zones
        : !zones.length
          ? 'This PDF has no zones. Draw a polygon instead, or add zones (Zone tool) first.'
          : null
  return (
    <>
      <div className="px-5 py-3">
        <FieldPanel orientation="horizontal" defaultLabelWidth={110}>
          <FieldPanelRow title="PDF">
            <FieldInputAdapter
              kind="select"
              aria-label="PDF"
              value={documentId}
              disabled={working || !pdfs?.length}
              onValueChange={setDocumentId}
            >
              {(pdfs ?? []).map((pdf) => (
                <option key={pdf.id} value={pdf.id}>
                  {pdf.name}
                </option>
              ))}
            </FieldInputAdapter>
          </FieldPanelRow>
          <FieldPanelRow title="Zone">
            <FieldInputAdapter
              kind="select"
              aria-label="Zone"
              value={zoneId}
              disabled={working || !list.length}
              onValueChange={setZoneId}
            >
              {list.map((item) => (
                <option key={item.zoneId} value={item.zoneId}>
                  {`${item.zoneSetName} › ${item.name} (page ${item.pageLabel})`}
                </option>
              ))}
            </FieldInputAdapter>
          </FieldPanelRow>
          <FieldPanelRow title="Margin" description="Around the zone, at printed size.">
            <FieldInputAdapter
              kind="number"
              aria-label="Margin"
              value={boardLengthInUnits(margin, units)}
              min={0}
              max={boardLengthInUnits(CLIP_PLAN.maxMarginMm, units)}
              unit={units}
              disabled={working}
              onValueChange={(value) => setMargin(boardLengthFromUnits(value ?? 0, units))}
            />
          </FieldPanelRow>
        </FieldPanel>
        {note && <p className="mt-2 text-muted-foreground text-xs">{note}</p>}
      </div>
      <DialogFooter className="shrink-0 border-t px-4 py-1 sm:flex-col sm:items-stretch">
        {failure && (
          <p role="alert" className="error">
            {failure}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            variant="ghost"
            size="sm"
            className="mr-auto"
            disabled={!documentId || working}
            onClick={() => props.onDrawPolygon(documentId, zone?.pageId ?? null)}
          >
            <PenTool /> Draw a polygon
          </Button>
          <Button variant="ghost" size="sm" aria-label="Cancel" onClick={props.onCancel}>
            Cancel <Kbd shortcut="esc" variant="ghost" size="sm" />
          </Button>
          <Button
            data-dialog-submit
            variant="outline"
            size="sm"
            aria-label="Place"
            onClick={() => void place()}
            disabled={!zone || working}
          >
            {working ? <Loader2 className="animate-spin" /> : null}
            Place
          </Button>
        </div>
      </DialogFooter>
    </>
  )
}
