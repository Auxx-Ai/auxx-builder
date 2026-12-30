/**
 * Visual style pictures: one small box in each style, after the mockup's `StyleThumb`. Hidden line
 * draws background faces with edges; Colors one flat material color; Shaded lit faces; Realistic
 * lit, textured faces with a soft shadow and no edges. Material colors are fixed hues (they stand
 * for a material, which does not change with the theme); edges, paper and the shadow follow the
 * theme.
 */
import type { ReactNode } from 'react'
import type { VisualStyle } from '../../model/view-presentation'
import { GalleryPictureFrame, usePatternId } from './frame'

const FACES = {
  top: 'M30 26 L60 13 L90 26 L60 39 Z',
  left: 'M30 26 L60 39 L60 70 L30 57 Z',
  right: 'M90 26 L60 39 L60 70 L90 57 Z',
} as const

/** The material's flat color, and its tones lit from the upper left. */
const MATERIAL = '#d4bc8c'
const LIT = { top: '#e9dbb9', left: '#cdb588', right: '#a88d5e' } as const
const REALISTIC = { top: '#dfc79c', left: '#b8975f', right: '#8f7144' } as const

function Box({
  fills,
  edges,
  grain,
}: {
  fills: { top: string; left: string; right: string } | 'paper'
  edges: boolean
  grain?: string
}) {
  const face = (side: keyof typeof FACES) => (
    <path
      d={FACES[side]}
      className={[fills === 'paper' ? 'gp-face-paper' : '', edges ? 'gp-edge' : '']
        .filter(Boolean)
        .join(' ')}
      fill={fills === 'paper' ? undefined : fills[side]}
    />
  )
  return (
    <g>
      {face('top')}
      {face('left')}
      {face('right')}
      {grain && (
        <>
          <path d={FACES.left} fill={`url(#${grain}-left)`} />
          <path d={FACES.right} fill={`url(#${grain}-right)`} />
          <path d={FACES.top} fill={`url(#${grain}-top)`} />
        </>
      )}
    </g>
  )
}

function HiddenLine() {
  return (
    <GalleryPictureFrame>
      <Box fills="paper" edges />
    </GalleryPictureFrame>
  )
}

function Colors() {
  return (
    <GalleryPictureFrame>
      <Box fills={{ top: MATERIAL, left: MATERIAL, right: MATERIAL }} edges />
    </GalleryPictureFrame>
  )
}

function Shaded() {
  return (
    <GalleryPictureFrame>
      <Box fills={LIT} edges />
    </GalleryPictureFrame>
  )
}

function Realistic() {
  const id = usePatternId('grain')
  /** Planks along each face: lines following the face's slope, 6 units apart. */
  const planks = (suffix: string, slope: number) => (
    <pattern
      id={`${id}-${suffix}`}
      width="120"
      height="6"
      patternUnits="userSpaceOnUse"
      patternTransform={`skewY(${(Math.atan(slope) * 180) / Math.PI})`}
    >
      <line x1="0" x2="120" y1="3" y2="3" className="gp-grain" />
    </pattern>
  )
  return (
    <GalleryPictureFrame>
      <defs>
        {planks('left', 13 / 30)}
        {planks('right', -13 / 30)}
        {planks('top', 13 / 30)}
      </defs>
      <ellipse cx="66" cy="69" rx="38" ry="6" className="gp-shadow" />
      <Box fills={REALISTIC} edges={false} grain={id} />
    </GalleryPictureFrame>
  )
}

/** Visual style pictures by key (`visual-style/<VisualStyle>`). */
export const VISUAL_STYLE_PICTURES: Readonly<
  Record<`visual-style/${VisualStyle}`, () => ReactNode>
> = {
  'visual-style/HiddenLine': () => <HiddenLine />,
  'visual-style/Colors': () => <Colors />,
  'visual-style/Shaded': () => <Shaded />,
  'visual-style/Realistic': () => <Realistic />,
}
