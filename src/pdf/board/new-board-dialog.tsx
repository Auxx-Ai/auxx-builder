/**
 * New board: the board's type, each a starting recipe (`board-recipes.ts`), and its subject:
 *
 * - **Floor**: a PDF and its plan sheet; the level's name (from the sheet's views or title).
 * - **Pour**: a zone of a zone set and a margin, or **one board per zone** of the zone's set (New
 *   boards from zone set).
 * - **Element**: elements of the drawing index picked by their mark, one board each (New boards
 *   from elements); or **Draw a region** on a plan, the region sent back as the board's subject.
 * - **Free**: a name.
 *
 * The dialog asks; the app reads, builds and saves (`use-new-board.tsx`).
 */
import { Loader2, PenTool } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { BOARD_TYPES, type BoardType } from '../../board/model'
import { Button } from '../../ui/components/button'
import { Checkbox } from '../../ui/components/checkbox'
import { Dialog, DialogContent, DialogFooter } from '../../ui/components/dialog'
import { DialogNav } from '../../ui/components/dialog-nav'
import { Kbd } from '../../ui/components/kbd'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import { GalleryGrid } from '../../ui/gallery-picker'
import type { NewBoardRequest } from './board-recipe-request'
import { BOARD_RECIPES, BOARD_TYPE_DESCRIPTIONS } from './board-recipes'
import { BOARD_TYPE_GALLERY } from './board-type-chip'
import type { PdfDisplayUnits } from '../app/format'
import { boardLengthFromUnits, boardLengthInUnits } from './board-units'
import { CLIP_PLAN, type ClipPlanZone } from './clip-plan'
import { SearchClearButton } from '../../ui/components/search-clear'

/** A page as the Floor type offers it. */
export interface NewBoardPage {
  id: string
  /** "A-101 · LEVEL 1 FLOOR PLAN", else the page label. */
  label: string
  /** The level's name it suggests. */
  level: string
}

/** An element as the Element type offers it. */
export interface NewBoardElement {
  key: string
  mark: string
  label: string
}

export type { NewBoardRequest }

export interface NewBoardDialogProps {
  open: boolean
  /** The set new boards go into, or null. */
  setName: string | null
  /** The library's PDFs, the set's and the active one first. */
  listPdfs(): Promise<{ id: string; name: string }[]>
  pagesOf(documentId: string): Promise<NewBoardPage[] | string>
  zonesOf(documentId: string): Promise<ClipPlanZone[] | string>
  elementsOf(
    documentId: string,
  ): Promise<{ elements: NewBoardElement[]; note: string | null } | string>
  /** Makes the board(s); resolves with an error message, or null once made. */
  onCreate(request: NewBoardRequest): Promise<string | null>
  /** Element by region: the PDF opened with the Clip tool, the region drawn making the board. */
  onDrawRegion(documentId: string, name: string): void
  onCancel(): void
  /** The project's display units (BA10): the margin is shown and typed in them; absent: mm. */
  units?: PdfDisplayUnits
}

export function NewBoardDialog(props: NewBoardDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && props.onCancel()}>
      <DialogContent position="tc" innerClassName="p-0">
        <DialogNav
          title="New board"
          description="A detail board of a type: what it starts with and where its References look."
          crumbs={[{ label: 'New board' }]}
        />
        {props.open && <NewBoardContents {...props} />}
      </DialogContent>
    </Dialog>
  )
}

/** A read list: null while reading, the refusal as text. */
type Read<T> = T | string | null

function useRead<T>(read: (() => Promise<T | string>) | null, key: string): Read<T> {
  const [value, setValue] = useState<Read<T>>(null)
  useEffect(() => {
    if (!read) return
    let live = true
    setValue(null)
    void read().then(
      (result) => live && setValue(result),
      (error: unknown) =>
        live && setValue(error instanceof Error ? error.message : 'This PDF cannot be read.'),
    )
    return () => {
      live = false
    }
    // `key` names what is read.
  }, [key])
  return value
}

function NewBoardContents(props: NewBoardDialogProps) {
  const [type, setType] = useState<BoardType>('floor')
  const [pdfs, setPdfs] = useState<{ id: string; name: string }[] | null>(null)
  const [documentId, setDocumentId] = useState('')
  const [name, setName] = useState('Detail board')
  const [pageId, setPageId] = useState('')
  const [level, setLevel] = useState('')
  const [zoneId, setZoneId] = useState('')
  const [perZone, setPerZone] = useState(false)
  const units = props.units ?? 'mm'
  // Kept in mm; shown and typed in the project's units.
  const [margin, setMargin] = useState<number>(BOARD_RECIPES.pourMarginMm)
  const [filter, setFilter] = useState('')
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set())
  const [regionName, setRegionName] = useState('')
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
  const pages = useRead<NewBoardPage[]>(
    type === 'floor' && documentId ? () => props.pagesOf(documentId) : null,
    `pages|${type}|${documentId}`,
  )
  const zones = useRead<ClipPlanZone[]>(
    type === 'pour' && documentId ? () => props.zonesOf(documentId) : null,
    `zones|${type}|${documentId}`,
  )
  const elements = useRead<{ elements: NewBoardElement[]; note: string | null }>(
    type === 'element' && documentId ? () => props.elementsOf(documentId) : null,
    `elements|${type}|${documentId}`,
  )
  const pageList = Array.isArray(pages) ? pages : []
  const zoneList = Array.isArray(zones) ? zones : []
  const elementList = elements && typeof elements !== 'string' ? elements.elements : []
  // The first page or zone is chosen when the list arrives.
  useEffect(() => {
    if (!pageList.length || pageList.some((page) => page.id === pageId)) return
    setPageId(pageList[0].id)
    setLevel(pageList[0].level)
  }, [pageList, pageId])
  useEffect(() => {
    if (!zoneList.length || zoneList.some((zone) => zone.zoneId === zoneId)) return
    setZoneId(zoneList[0].zoneId)
  }, [zoneList, zoneId])
  const zone = zoneList.find((item) => item.zoneId === zoneId) ?? null
  const zonesInSet = zone ? zoneList.filter((item) => item.zoneSetId === zone.zoneSetId).length : 0
  const shown = useMemo(() => {
    const words = filter.trim().toLowerCase()
    return words
      ? elementList.filter((element) => element.label.toLowerCase().includes(words))
      : elementList
  }, [elementList, filter])

  const request: NewBoardRequest | null =
    type === 'free'
      ? name.trim()
        ? { type, name: name.trim() }
        : null
      : !documentId
        ? null
        : type === 'floor'
          ? pageId
            ? { type, documentId, pageId, level: level.trim() }
            : null
          : type === 'pour'
            ? zone
              ? perZone
                ? { type: 'pour-set', documentId, zoneSetId: zone.zoneSetId, marginMm: margin }
                : { type, documentId, zoneId: zone.zoneId, marginMm: margin }
              : null
            : type === 'element' && picked.size
              ? { type, documentId, keys: [...picked] }
              : null
  const count =
    request?.type === 'pour-set' ? zonesInSet : request?.type === 'element' ? picked.size : 1
  const create = async () => {
    if (!request || working) return
    setWorking(true)
    setFailure(null)
    const message = await props.onCreate(request)
    setWorking(false)
    if (message) setFailure(message)
  }
  const note =
    type === 'floor'
      ? typeof pages === 'string'
        ? pages
        : pages === null && documentId
          ? 'Reading pages…'
          : null
      : type === 'pour'
        ? typeof zones === 'string'
          ? zones
          : zones === null && documentId
            ? 'Reading zones…'
            : zones && !zones.length
              ? 'This PDF has no zones. Add a zone set and zones (Zone tool) first.'
              : null
        : type === 'element'
          ? typeof elements === 'string'
            ? elements
            : elements === null && documentId
              ? 'Reading the drawing index…'
              : (elements?.note ??
                (elements && !elementList.length
                  ? 'The drawing index lists no elements here. Draw a region instead.'
                  : null))
          : null

  return (
    <>
      <div className="flex flex-col gap-3 px-5 py-3" data-new-board-dialog="">
        <GalleryGrid<BoardType>
          aria-label="Board type"
          options={BOARD_TYPE_GALLERY.map((option) => ({
            ...option,
            itemProps: { 'data-board-type': option.value },
          }))}
          columns={BOARD_TYPES.length}
          value={type}
          onChoose={(value) => {
            setType(value)
            setFailure(null)
          }}
        />
        <p className="text-muted-foreground text-xs">{BOARD_TYPE_DESCRIPTIONS[type]}</p>
        <FieldPanel orientation="horizontal" defaultLabelWidth={110}>
          {type === 'free' ? (
            <FieldPanelRow title="Name">
              <FieldInputAdapter
                aria-label="Board name"
                value={name}
                disabled={working}
                onChange={(event) => setName(event.target.value)}
              />
            </FieldPanelRow>
          ) : (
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
          )}
          {type === 'floor' && (
            <>
              <FieldPanelRow title="Plan sheet">
                <FieldInputAdapter
                  kind="select"
                  aria-label="Plan sheet"
                  value={pageId}
                  disabled={working || !pageList.length}
                  onValueChange={(value) => {
                    setPageId(value)
                    const page = pageList.find((item) => item.id === value)
                    if (page) setLevel(page.level)
                  }}
                >
                  {pageList.map((page) => (
                    <option key={page.id} value={page.id}>
                      {page.label}
                    </option>
                  ))}
                </FieldInputAdapter>
              </FieldPanelRow>
              <FieldPanelRow title="Level" description="The board's subject and name.">
                <FieldInputAdapter
                  aria-label="Level"
                  value={level}
                  disabled={working}
                  onChange={(event) => setLevel(event.target.value)}
                />
              </FieldPanelRow>
            </>
          )}
          {type === 'pour' && (
            <>
              <FieldPanelRow title="Zone">
                <FieldInputAdapter
                  kind="select"
                  aria-label="Zone"
                  value={zoneId}
                  disabled={working || !zoneList.length}
                  onValueChange={setZoneId}
                >
                  {zoneList.map((item) => (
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
            </>
          )}
        </FieldPanel>
        {type === 'pour' && zone && (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={perZone}
              onCheckedChange={(checked) => setPerZone(checked === true)}
              data-new-board-per-zone=""
            />
            One board per zone of {zone.zoneSetName} ({zonesInSet})
          </label>
        )}
        {type === 'element' && (
          <div className="flex flex-col gap-2">
            <div className="relative">
              <FieldInputAdapter
                aria-label="Filter elements"
                placeholder="Filter by mark or kind"
                className="pr-7"
                value={filter}
                disabled={working || !elementList.length}
                onChange={(event) => setFilter(event.target.value)}
              />
              <SearchClearButton value={working ? '' : filter} floating />
            </div>
            <div
              className="max-h-56 overflow-y-auto rounded-md border p-1"
              data-new-board-elements={elementList.length}
            >
              {shown.map((element) => (
                <label
                  key={element.key}
                  className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-muted"
                >
                  <Checkbox
                    checked={picked.has(element.key)}
                    data-new-board-element={element.mark}
                    onCheckedChange={(checked) =>
                      setPicked((current) => {
                        const next = new Set(current)
                        if (checked === true) next.add(element.key)
                        else next.delete(element.key)
                        return next
                      })
                    }
                  />
                  <span className="truncate">{element.label}</span>
                </label>
              ))}
              {!shown.length && (
                <p className="px-2 py-1 text-muted-foreground text-xs">No elements.</p>
              )}
            </div>
            <div className="flex items-center gap-2">
              <FieldInputAdapter
                aria-label="Region name"
                placeholder="Name of a region (Core wall, Helix ramp)"
                value={regionName}
                disabled={working}
                onChange={(event) => setRegionName(event.target.value)}
              />
              <Button
                variant="ghost"
                size="sm"
                disabled={!documentId || working}
                data-new-board-draw-region=""
                onClick={() => props.onDrawRegion(documentId, regionName.trim())}
              >
                <PenTool /> Draw a region
              </Button>
            </div>
          </div>
        )}
        {note && <p className="text-muted-foreground text-xs">{note}</p>}
        {props.setName && count > 0 && (
          <p className="text-muted-foreground text-xs">
            {count === 1 ? 'The board is' : `The ${count} boards are`} added to the project{' '}
            {props.setName}.
          </p>
        )}
      </div>
      <DialogFooter className="shrink-0 border-t px-4 py-1 sm:flex-col sm:items-stretch">
        {failure && (
          <p role="alert" className="error">
            {failure}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" size="sm" aria-label="Cancel" onClick={props.onCancel}>
            Cancel <Kbd shortcut="esc" variant="ghost" size="sm" />
          </Button>
          <Button
            data-dialog-submit
            variant="outline"
            size="sm"
            aria-label="Create"
            onClick={() => void create()}
            disabled={!request || working}
          >
            {working ? <Loader2 className="animate-spin" /> : null}
            {count > 1 ? `Create ${count} boards` : 'Create'}
          </Button>
        </div>
      </DialogFooter>
    </>
  )
}
