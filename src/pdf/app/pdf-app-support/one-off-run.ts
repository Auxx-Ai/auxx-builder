import type { PdfLabelFont } from '../../model/markup'
import type { PdfHostedTool, PdfMarkupStyleDefaults } from '../../tools/common'
import type { PdfToolId } from '../actions'

/** A tool run started for one use: Edit sketch, Create Similar, Continue, Callout on a selection. */
export interface PdfOneOffRun {
  tool: PdfHostedTool<unknown>
  /** Create Similar of a PDF-2 kind: the style the run draws with (nothing remembered). */
  styles?: PdfMarkupStyleDefaults
  /**
   * The tool that comes back when the run ends by itself (its markup placed, Escape, the bar's
   * Cancel): Select text after Callout on a text selection. Absent: Select.
   */
  returnTo?: PdfToolId
  /**
   * The active takeoff condition the run draws with: the tool keeps running after each object; the
   * condition is active while this run is.
   */
  conditionId?: string
  /** The selection stays while the run is armed (Copy and Cut with Base Point). */
  keepsSelection?: boolean
  /**
   * The markup type the run draws its kind with, null: untyped; set by Create Similar, a Tool Chest
   * tool or the bar's Type field. Absent: the bar's remembered type.
   */
  markupTypeId?: string | null
  /**
   * Create Similar of a labelled plain kind: the label the run starts with, the markups' own where
   * their type's differs (`withNewMarkupTypes`).
   */
  labelText?: string
  /**
   * Create Similar of a labelled plain kind: the label font its markups take (absent: the default),
   * their own where their type's differs.
   */
  labelFont?: PdfLabelFont
}
