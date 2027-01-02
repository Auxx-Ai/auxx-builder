/**
 * The pictures of the ribbon's menus, by gallery key (`src/ui/gallery-pictures`), and of its tooltip
 * cards. The ribbon is on every page and shows a picture only in an open menu or card, so the
 * drawings are chunks of their own; an empty frame keeps the place meanwhile.
 */
import type { ReactNode } from 'react'
import { GalleryPictureFrame } from '../../../ui/gallery-pictures/frame'
import '../../../ui/gallery-pictures/gallery-pictures.css'
import { deferredComponent } from '../deferred-component'

const Picture = deferredComponent<{ pictureKey: string }>(
  () =>
    import('../../../ui/gallery-pictures').then(
      ({ galleryPicture }) =>
        ({ pictureKey }) =>
          galleryPicture(pictureKey),
    ),
  { fallback: () => <GalleryPictureFrame>{null}</GalleryPictureFrame> },
)

export const ribbonPicture = (key: string | undefined): ReactNode =>
  key ? <Picture key={key} pictureKey={key} /> : undefined

export const RibbonExplainPicture = deferredComponent(
  () => import('./ribbon-explain-picture').then((module) => module.ExplainCardPicture),
  {
    fallback: () => <div className="h-24 rounded-md border bg-muted/30" aria-hidden />,
  },
)
