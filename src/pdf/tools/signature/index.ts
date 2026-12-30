/**
 * The Signature tool: places a saved signature's mark as a stamp, with an optional name and date
 * under it, and hands the choices of its dropdown to the app.
 */
export {
  SIGNATURE_CAPTION,
  type SignatureCaptionInput,
  signatureCaptionDraft,
  signatureCaptionLines,
  signatureCaptionSizePt,
} from './caption'
export {
  parseSignatureRequest,
  type PdfSignatureRequest,
  type PdfSignatureTool,
  type PdfSignatureToolStep,
  signatureRequestValue,
  withSignatureRequests,
} from './requests'
export {
  appSignatureToolEnv,
  beginSignatureTool,
  memorySignatureToolPreferences,
  NO_INITIALS_MESSAGE,
  PDF_SIGNATURE_CHORD,
  PDF_SIGNATURE_TOOL_ID,
  pdfSignatureTool,
  SIGNATURE_DATE_FIELD,
  SIGNATURE_ENTRY_FIELD,
  SIGNATURE_NAME_FIELD,
  type SignatureToolEnv,
  type SignatureToolPreferences,
  type SignatureToolRun,
  type SignatureToolState,
  signatureDrafts,
  signatureEntryOfSource,
  signatureSimilarRun,
  signatureToolRun,
  UNREADABLE_SIGNATURE_MESSAGE,
} from './signature-tool'
