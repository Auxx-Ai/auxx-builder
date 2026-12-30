/**
 * Gallery pictures of the combined justification picker (`src/ui/justification-picker.tsx`): the
 * run's cross-section, looking along it, with the drawn line as a point and its two reference lines
 * in the accent color. Keys: `justification-section/<beam | duct | cable-tray>/<vertical>-<horizontal>`,
 * vertical `top | center | bottom`, horizontal `left | center | right`. Schematic, not to scale.
 */
import type { ReactNode } from 'react'
import { GALLERY_PICTURE_SIZE, GalleryPictureFrame } from './frame'

interface SectionShape {
  x0: number
  x1: number
  y0: number
  y1: number
  /** The section's outline; inner rings are cut out (`evenodd`). */
  path: string
}

const SECTION_SHAPES: Readonly<Record<string, SectionShape>> = {
  // An I-section: two flanges and a web.
  beam: {
    x0: 40,
    x1: 80,
    y0: 14,
    y1: 66,
    path: 'M40 14 H80 V22 H63.5 V58 H80 V66 H40 V58 H56.5 V22 H40 Z',
  },
  // A rectangular duct: its sheet around the air.
  duct: {
    x0: 30,
    x1: 90,
    y0: 20,
    y1: 60,
    path: 'M30 20 H90 V60 H30 Z M34 24 V56 H86 V24 Z',
  },
  // A cable tray: two side rails and the bottom, open at the top.
  'cable-tray': {
    x0: 28,
    x1: 92,
    y0: 24,
    y1: 56,
    path: 'M28 24 H33 V51 H87 V24 H92 V56 H28 Z',
  },
}

const VERTICALS = ['top', 'center', 'bottom'] as const
const HORIZONTALS = ['left', 'center', 'right'] as const

function JustificationSection({ shape, x, y }: { shape: SectionShape; x: number; y: number }) {
  return (
    <GalleryPictureFrame>
      <path d={shape.path} fillRule="evenodd" className="gp-core gp-edge" />
      <line x1={6} x2={GALLERY_PICTURE_SIZE.width - 6} y1={y} y2={y} className="gp-ref-line" />
      <line x1={x} x2={x} y1={4} y2={GALLERY_PICTURE_SIZE.height - 4} className="gp-ref-line" />
      <circle cx={x} cy={y} r={4} className="gp-location-head" />
    </GalleryPictureFrame>
  )
}

/** The pictures by key, as the header lists them. */
export const JUSTIFICATION_SECTION_PICTURES: Readonly<Record<string, () => ReactNode>> =
  Object.fromEntries(
    Object.entries(SECTION_SHAPES).flatMap(([section, shape]) =>
      VERTICALS.flatMap((vertical, row) =>
        HORIZONTALS.map((horizontal, column) => [
          `justification-section/${section}/${vertical}-${horizontal}`,
          () => (
            <JustificationSection
              shape={shape}
              x={shape.x0 + ((shape.x1 - shape.x0) * column) / 2}
              y={shape.y0 + ((shape.y1 - shape.y0) * row) / 2}
            />
          ),
        ]),
      ),
    ),
  )
