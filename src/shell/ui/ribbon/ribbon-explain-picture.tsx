/** The picture of a ribbon button's tooltip card, a chunk of its own (`ribbon-picture.tsx`). */
import { ExplainPictureBox, useExplainAnimate } from '../../../ui/explain/explain-host'
import type { ExplainPicture } from '../../../ui/explain/types'

export function ExplainCardPicture({ picture }: { picture: ExplainPicture }) {
  return <ExplainPictureBox picture={picture} animate={useExplainAnimate()} />
}
