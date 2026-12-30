import { memo } from 'react'
import './colour-icons.css'
import { ICONS as B00_FIRST } from './batches/00-first'
import { ICONS as B01_BUILD_SITE_A } from './batches/01-build-site-a'
import { ICONS as B01_BUILD_SITE_B } from './batches/01-build-site-b'
import { ICONS as B02_ELEMENT_EDIT } from './batches/02-element-edit'
import { ICONS as B03_TRANSFORM } from './batches/03-transform'
import { ICONS as B04_ORGANIZE_MANAGE_A } from './batches/04-organize-manage-a'
import { ICONS as B04_ORGANIZE_MANAGE_B } from './batches/04-organize-manage-b'
import { ICONS as B05_SKETCH_ANNOTATE_A } from './batches/05-sketch-annotate-a'
import { ICONS as B05_SKETCH_ANNOTATE_B } from './batches/05-sketch-annotate-b'
import { ICONS as B06_DESIGN_VIEWS_A } from './batches/06-design-views-a'
import { ICONS as B06_DESIGN_VIEWS_B } from './batches/06-design-views-b'
import { ICONS as B07_PDF_VIEW_A } from './batches/07-pdf-view-a'
import { ICONS as B07_PDF_VIEW_B } from './batches/07-pdf-view-b'
import { ICONS as B08_PDF_MARKUP } from './batches/08-pdf-markup'
import { ICONS as B09_PDF_DOCUMENT_FORMS } from './batches/09-pdf-document-forms'
import { ICONS as B10_PDF_MEASURE_TAKEOFF } from './batches/10-pdf-measure-takeoff'
import { ICONS as B11_ESTIMATOR_ESTIMATE_A } from './batches/11-estimator-estimate-a'
import { ICONS as B11_ESTIMATOR_ESTIMATE_B } from './batches/11-estimator-estimate-b'
import { ICONS as B12_ESTIMATOR_PRICING } from './batches/12-estimator-pricing'
import { ICONS as B13_ESTIMATOR_OUTPUT_VIEW } from './batches/13-estimator-output-view'
import { ICONS as B14_SIDEBAR_DOCUMENTS } from './batches/14-sidebar-documents'
import { ICONS as B15_SIDEBAR_DESIGN } from './batches/15-sidebar-design'
import { ICONS as B16_SIDEBAR_PDF } from './batches/16-sidebar-pdf'
import { ICONS as B17_MEP_PIPING } from './batches/17-mep-piping'
import { ICONS as B18_FIXES } from './batches/18-fixes'
import { ICONS as B19_FAMILY_CONSTRAINTS } from './batches/19-family-constraints'
import { ICONS as B20_RIBBON_LISTS } from './batches/20-ribbon-lists'
import { ICONS as B21_RIBBON_COMMANDS_A } from './batches/21-ribbon-commands-a'
import { ICONS as B21_RIBBON_COMMANDS_B } from './batches/21-ribbon-commands-b'
import { ICONS as B22_MEP_HVAC_ELECTRICAL } from './batches/22-mep-hvac-electrical'
import { ICONS as B23_EXPORT } from './batches/23-export'
import { ICONS as B24_STYLES } from './batches/24-styles'
import { ICONS as B25_LEGENDS } from './batches/25-legends'
import { ICONS as B26_VIEW_TITLES } from './batches/26-view-titles'
import { ICONS as B27_PARTS } from './batches/27-parts'
import { ICONS as B28_REVISIONS } from './batches/28-revisions'
import { ICONS as B29_ANALYTICAL } from './batches/29-analytical'
import { ICONS as B30_REBAR_A } from './batches/30-rebar-a'
import { ICONS as B30_REBAR_B } from './batches/30-rebar-b'
import { ICONS as B31_MEMBER_CUTS } from './batches/31-member-cuts'
import { ICONS as B32_FILE_MENU } from './batches/32-file-menu'
import { ICONS as B33_TAGS } from './batches/33-tags'
import { ICONS as B34_PLACE_RIBBON } from './batches/34-place-ribbon'
import { ICONS as B35_STEEL_PLATES } from './batches/35-steel-plates'
import { ICONS as B36_ROOF_LINES } from './batches/36-roof-lines'
import { type IconDrawing, type IconDrawings, IconSvg, type Master, masterForSize } from './kit'

/**
 * Colour icons: every icon by id, and `ColourIcon`, which draws one at an explicit size.
 * `INVENTORY.md` maps the commands and sidebar rows to their icon ids.
 */

export { type IconDrawing, type Master, masterForSize }

const DRAWINGS = new Map<string, IconDrawing>(
  (
    [
      B00_FIRST,
      B01_BUILD_SITE_A,
      B01_BUILD_SITE_B,
      B02_ELEMENT_EDIT,
      B03_TRANSFORM,
      B04_ORGANIZE_MANAGE_A,
      B04_ORGANIZE_MANAGE_B,
      B05_SKETCH_ANNOTATE_A,
      B05_SKETCH_ANNOTATE_B,
      B06_DESIGN_VIEWS_A,
      B06_DESIGN_VIEWS_B,
      B07_PDF_VIEW_A,
      B07_PDF_VIEW_B,
      B08_PDF_MARKUP,
      B09_PDF_DOCUMENT_FORMS,
      B10_PDF_MEASURE_TAKEOFF,
      B11_ESTIMATOR_ESTIMATE_A,
      B11_ESTIMATOR_ESTIMATE_B,
      B12_ESTIMATOR_PRICING,
      B13_ESTIMATOR_OUTPUT_VIEW,
      B14_SIDEBAR_DOCUMENTS,
      B15_SIDEBAR_DESIGN,
      B16_SIDEBAR_PDF,
      B17_MEP_PIPING,
      B18_FIXES,
      B19_FAMILY_CONSTRAINTS,
      B20_RIBBON_LISTS,
      B21_RIBBON_COMMANDS_A,
      B21_RIBBON_COMMANDS_B,
      B22_MEP_HVAC_ELECTRICAL,
      B23_EXPORT,
      B24_STYLES,
      B25_LEGENDS,
      B26_VIEW_TITLES,
      B27_PARTS,
      B28_REVISIONS,
      B29_ANALYTICAL,
      B30_REBAR_A,
      B30_REBAR_B,
      B31_MEMBER_CUTS,
      B32_FILE_MENU,
      B33_TAGS,
      B34_PLACE_RIBBON,
      B35_STEEL_PLATES,
      B36_ROOF_LINES,
    ] as readonly IconDrawings[]
  ).flatMap((icons) => Object.entries(icons)),
)

/** The id of every drawn icon. */
export const colourIconIds = (): string[] => [...DRAWINGS.keys()]

/** The drawings of the icon with this id, if it is drawn. */
export const colourIconSpec = (id: string): IconDrawing | undefined => DRAWINGS.get(id)

/**
 * One colour icon at `size` px (CI4): the size picks the master unless `master` forces one. Every
 * caller passes the size it draws at. An unknown id draws nothing. Memoized: the ribbon renders with
 * every editor render, and the drawing only follows these (primitive) props.
 */
export const ColourIcon = memo(function ColourIcon({
  id,
  size,
  master,
  className,
}: {
  id: string
  size: number
  master?: Master
  className?: string
}) {
  const icon = DRAWINGS.get(id)
  if (!icon) return null
  return <IconSvg icon={icon} size={size} master={master} className={className} />
})
