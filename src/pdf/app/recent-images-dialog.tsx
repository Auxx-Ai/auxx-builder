import { useEffect, useState } from 'react'
import { Dialog, DialogContent } from '../../ui/components/dialog'
import { DialogNav } from '../../ui/components/dialog-nav'
import type { PdfDocumentImage } from '../commands/image'

export interface RecentImagesDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The images of the open PDF, newest first (`documentImages`). */
  images: readonly PdfDocumentImage[]
  /** The stored file of an image, for its thumbnail; null when it is missing. */
  bytes(assetId: string): Promise<Uint8Array | null>
  /** Starts the Image tool with the chosen image. */
  onPick(image: PdfDocumentImage): void
}

/**
 * Markup › Image › Image from this PDF: the images the open PDF already holds, to place one again
 * without a file. The asset is stored once however often it is placed. A library across documents
 * is the Tool Chest.
 */
export function RecentImagesDialog(props: RecentImagesDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent position="tc" innerClassName="p-0">
        <DialogNav
          title="Image from this PDF"
          description="Place an image this PDF already holds again."
          crumbs={[{ label: 'Images' }]}
        />
        {props.open && (
          <ul
            className="grid max-h-[60dvh] grid-cols-3 gap-2 overflow-auto p-4"
            aria-label="Images of this PDF"
          >
            {props.images.map((image) => (
              <li key={image.assetId}>
                <button
                  type="button"
                  className="flex w-full flex-col items-center gap-1 rounded-md border border-border p-2 text-xs hover:bg-muted/60"
                  data-image-asset={image.assetId}
                  onClick={() => {
                    props.onPick(image)
                    props.onOpenChange(false)
                  }}
                >
                  <Thumbnail image={image} bytes={props.bytes} />
                  <span className="w-full truncate" title={image.name}>
                    {image.name}
                  </span>
                  <span className="muted">
                    {image.pixelWidth.toLocaleString('en-US')} ×{' '}
                    {image.pixelHeight.toLocaleString('en-US')} px
                    {image.count > 1 ? `, placed ${image.count} times` : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  )
}

function Thumbnail({
  image,
  bytes,
}: {
  image: PdfDocumentImage
  bytes: RecentImagesDialogProps['bytes']
}) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    let made: string | null = null
    void bytes(image.assetId).then((data) => {
      if (!live || !data) return
      made = URL.createObjectURL(new Blob([data.slice()], { type: image.mediaType }))
      setUrl(made)
    })
    return () => {
      live = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [image.assetId, image.mediaType, bytes])
  return (
    <span className="grid h-20 w-full place-items-center overflow-hidden rounded-sm bg-muted/50">
      {url && <img src={url} alt="" className="max-h-20 max-w-full object-contain" />}
    </span>
  )
}
