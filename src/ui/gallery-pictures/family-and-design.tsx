/**
 * Gallery pictures of the rollout package `GR-B` (gallery rollout, `GR-0` contract): Family forms (`family-form/<value>`), New design layouts (`new-design-layout/<value>`) and ceilings (`new-design-ceiling/<value>`).
 * `<value>` is the option's saved value. Drawn as the pilot's pictures are: inside
 * `GalleryPictureFrame`, theme colors only (`gallery-pictures.css`), no raster images.
 *
 * Family forms: the solid each way makes, its profile in the accent color (Extrusion's front face,
 * Revolve's half section beside the dashed axis, Sweep's profile at the start of the dashed path,
 * Blend's square base under its round top).
 * Layouts: the footprint in plan, walls in poché, the garage door in the accent color. Ceilings:
 * the building in section, the roof over the walls.
 */
import type { ReactNode } from 'react'
import type { TemplateCeilingKind, TemplateKind } from '../../model/picture-options'
import { GalleryPictureFrame } from './frame'

/** The family forms drawn (`FamilyForm` of `src/app/family-form-bar.ts`, spelled out). */
type FamilyForm = 'extrusion' | 'revolve' | 'sweep' | 'blend'

const FORMS: Readonly<Record<FamilyForm, () => ReactNode>> = {
  // An L profile pushed back along (24, -16): the hidden faces first, the profile on top.
  extrusion: () => (
    <GalleryPictureFrame>
      <polygon points="22,30 40,30 64,14 46,14" className="gp-core gp-edge" />
      <polygon points="40,30 40,58 64,42 64,14" className="gp-core gp-edge" />
      <polygon points="40,58 62,58 86,42 64,42" className="gp-core gp-edge" />
      <polygon points="62,58 62,70 86,54 86,42" className="gp-core gp-edge" />
      <polygon points="22,70 62,70 62,58 40,58 40,30 22,30" className="gp-symbol" />
    </GalleryPictureFrame>
  ),
  // A vase turned about a vertical axis; the profile is its right half.
  revolve: () => (
    <GalleryPictureFrame>
      <path
        d="M38 20 C38 34 30 46 30 64 A30 8 0 0 0 90 64 C90 46 82 34 82 20 Z"
        className="gp-core gp-edge"
      />
      <ellipse cx={60} cy={20} rx={22} ry={5.5} className="gp-face-paper gp-edge" />
      <path d="M60 20 H82 C82 34 90 46 90 64 H60" className="gp-symbol-mark" />
      <path d="M60 6 V78" className="gp-wall-end" />
    </GalleryPictureFrame>
  ),
  // A round profile carried along a curved path.
  sweep: () => (
    <GalleryPictureFrame>
      <path
        d="M20 53 C38 53 48 17 102 17 L102 31 C52 31 42 67 20 67 Z"
        className="gp-core gp-edge"
      />
      <ellipse cx={102} cy={24} rx={3} ry={7} className="gp-face-paper gp-edge" />
      <path d="M20 60 C40 60 50 24 102 24" className="gp-wall-end" />
      <ellipse cx={20} cy={60} rx={4} ry={7} className="gp-symbol" />
    </GalleryPictureFrame>
  ),
  // A square base blended into a round top; the base is the sketch.
  blend: () => (
    <GalleryPictureFrame>
      <path d="M24 60 L60 72 L96 60 L80 20 A20 6 0 0 0 40 20 Z" className="gp-core gp-edge" />
      <ellipse cx={60} cy={20} rx={20} ry={6} className="gp-face-paper gp-edge" />
      <path d="M24 60 L60 48 L96 60 L60 72 Z" className="gp-symbol-mark" />
      <path d="M24 60 L40 20 M96 60 L80 20 M60 72 L60 26" className="gp-wall-end" />
    </GalleryPictureFrame>
  ),
}

/** The garage door on the front wall, from `x0` to `x1`. */
const Door = ({ x0, x1 }: { x0: number; x1: number }) => (
  <path d={`M${x0} 63.5 H${x1}`} className="gp-symbol-mark" />
)

const LAYOUTS: Readonly<Record<TemplateKind, () => ReactNode>> = {
  // Nothing drawn yet: the empty sheet and the origin.
  custom: () => (
    <GalleryPictureFrame>
      <rect x={24} y={14} width={72} height={52} className="gp-empty" />
      <circle cx={24} cy={66} r={2} className="gp-symbol" />
      <path d="M24 66 H36 M24 66 V54" className="gp-symbol-mark" />
    </GalleryPictureFrame>
  ),
  rectangle: () => (
    <GalleryPictureFrame>
      <path
        d="M24 14 H96 V66 H24 Z M29 19 V61 H91 V19 Z"
        fillRule="evenodd"
        className="gp-poche gp-edge"
      />
      <Door x0={42} x1={78} />
    </GalleryPictureFrame>
  ),
  'l-shape': () => (
    <GalleryPictureFrame>
      <path
        d="M24 14 H96 V42 H66 V66 H24 Z M29 19 V61 H61 V37 H91 V19 Z"
        fillRule="evenodd"
        className="gp-poche gp-edge"
      />
      <Door x0={34} x1={56} />
    </GalleryPictureFrame>
  ),
}

/** Section: the ground and two walls up to `left` and `right` (their tops' heights). */
const Walls = ({ left, right }: { left: number; right: number }) => (
  <>
    <path d="M10 70 H110" className="gp-thin" />
    <rect x={22} y={left} width={5} height={70 - left} className="gp-poche gp-edge" />
    <rect x={93} y={right} width={5} height={70 - right} className="gp-poche gp-edge" />
  </>
)

const CEILINGS: Readonly<Record<TemplateCeilingKind, () => ReactNode>> = {
  flat: () => (
    <GalleryPictureFrame>
      <Walls left={32} right={32} />
      <rect x={18} y={26} width={84} height={6} className="gp-cladding gp-edge" />
    </GalleryPictureFrame>
  ),
  gable: () => (
    <GalleryPictureFrame>
      <Walls left={48} right={48} />
      <polygon points="14,48 60,14 106,48 106,54 60,20 14,54" className="gp-cladding gp-edge" />
    </GalleryPictureFrame>
  ),
  shed: () => (
    <GalleryPictureFrame>
      <Walls left={51} right={30} />
      <polygon points="14,48 106,20 106,26 14,54" className="gp-cladding gp-edge" />
    </GalleryPictureFrame>
  ),
}

const keyed = <K extends string>(prefix: string, drawings: Readonly<Record<K, () => ReactNode>>) =>
  Object.fromEntries(
    Object.entries<() => ReactNode>(drawings).map(([value, draw]) => [`${prefix}/${value}`, draw]),
  )

export const FAMILY_AND_DESIGN_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  ...keyed('family-form', FORMS),
  ...keyed('new-design-layout', LAYOUTS),
  ...keyed('new-design-ceiling', CEILINGS),
}
