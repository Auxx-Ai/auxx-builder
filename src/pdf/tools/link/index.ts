/**
 * The Link tool (PDF-5 plan; P5-d). WIRING: Markup › Links › Hyperlink (`HL`) starts it through
 * `withLinkRequests`; each request opens the link dialog (`src/pdf/links`).
 */
export {
  beginLink,
  hotspotOfDraft,
  LINK_SHAPE_FIELD,
  linkStatusRow,
  linkToolStyle,
  PDF_LINK_CHORD,
  PDF_LINK_TOOL,
  PDF_LINK_TOOL_ID,
  type PdfLinkRequest,
  type PdfLinkTool,
  type PdfLinkToolState,
  reduceLink,
  withLinkRequests,
} from './link-tool'
