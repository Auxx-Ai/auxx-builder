/**
 * The icons of the apps' own tools (`index.tsx` has the shell's: home, the project, the library and
 * the shared menus). Imported for its effect by each app's entry, so an app never draws without
 * them; `ColourIcon` fetches them should anything else ask for one.
 */
import { ICONS as B01_BUILD_SITE_B } from './batches/01-build-site-b'
import { ICONS as B02_ELEMENT_EDIT } from './batches/02-element-edit'
import { ICONS as B03_TRANSFORM } from './batches/03-transform'
import { ICONS as B05_SKETCH_ANNOTATE_A } from './batches/05-sketch-annotate-a'
import { ICONS as B05_SKETCH_ANNOTATE_B } from './batches/05-sketch-annotate-b'
import { ICONS as B06_DESIGN_VIEWS_A } from './batches/06-design-views-a'
import { ICONS as B06_DESIGN_VIEWS_B } from './batches/06-design-views-b'
import { ICONS as B07_PDF_VIEW_A } from './batches/07-pdf-view-a'
import { ICONS as B08_PDF_MARKUP } from './batches/08-pdf-markup'
import { ICONS as B09_PDF_DOCUMENT_FORMS } from './batches/09-pdf-document-forms'
import { ICONS as B11_ESTIMATOR_ESTIMATE_B } from './batches/11-estimator-estimate-b'
import { ICONS as B15_SIDEBAR_DESIGN } from './batches/15-sidebar-design'
import { ICONS as B17_MEP_PIPING } from './batches/17-mep-piping'
import { ICONS as B19_FAMILY_CONSTRAINTS } from './batches/19-family-constraints'
import { ICONS as B20_RIBBON_LISTS } from './batches/20-ribbon-lists'
import { ICONS as B21_RIBBON_COMMANDS_A } from './batches/21-ribbon-commands-a'
import { ICONS as B21_RIBBON_COMMANDS_B } from './batches/21-ribbon-commands-b'
import { ICONS as B22_MEP_HVAC_ELECTRICAL } from './batches/22-mep-hvac-electrical'
import { ICONS as B24_STYLES } from './batches/24-styles'
import { ICONS as B25_LEGENDS } from './batches/25-legends'
import { ICONS as B26_VIEW_TITLES } from './batches/26-view-titles'
import { ICONS as B27_PARTS } from './batches/27-parts'
import { ICONS as B28_REVISIONS } from './batches/28-revisions'
import { ICONS as B29_ANALYTICAL } from './batches/29-analytical'
import { ICONS as B30_REBAR_A } from './batches/30-rebar-a'
import { ICONS as B30_REBAR_B } from './batches/30-rebar-b'
import { ICONS as B31_MEMBER_CUTS } from './batches/31-member-cuts'
import { ICONS as B33_TAGS } from './batches/33-tags'
import { ICONS as B34_PLACE_RIBBON } from './batches/34-place-ribbon'
import { ICONS as B35_STEEL_PLATES } from './batches/35-steel-plates'
import { ICONS as B36_ROOF_LINES } from './batches/36-roof-lines'
import { ICONS as B37_SUN } from './batches/37-sun'
import { ICONS as B38_SHARE } from './batches/38-share'
import { addColourIcons } from './index'

addColourIcons([
  B01_BUILD_SITE_B,
  B02_ELEMENT_EDIT,
  B03_TRANSFORM,
  B05_SKETCH_ANNOTATE_A,
  B05_SKETCH_ANNOTATE_B,
  B06_DESIGN_VIEWS_A,
  B06_DESIGN_VIEWS_B,
  B07_PDF_VIEW_A,
  B08_PDF_MARKUP,
  B09_PDF_DOCUMENT_FORMS,
  B11_ESTIMATOR_ESTIMATE_B,
  B15_SIDEBAR_DESIGN,
  B17_MEP_PIPING,
  B19_FAMILY_CONSTRAINTS,
  B20_RIBBON_LISTS,
  B21_RIBBON_COMMANDS_A,
  B21_RIBBON_COMMANDS_B,
  B22_MEP_HVAC_ELECTRICAL,
  B24_STYLES,
  B25_LEGENDS,
  B26_VIEW_TITLES,
  B27_PARTS,
  B28_REVISIONS,
  B29_ANALYTICAL,
  B30_REBAR_A,
  B30_REBAR_B,
  B31_MEMBER_CUTS,
  B33_TAGS,
  B34_PLACE_RIBBON,
  B35_STEEL_PLATES,
  B36_ROOF_LINES,
  B37_SUN,
  B38_SHARE,
])
