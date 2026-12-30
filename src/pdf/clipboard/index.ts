/** The PDF markup clipboard (PDF-2 brief, P2-j). */
export {
  CLIPBOARD_REFUSALS,
  type ClipboardStorage,
  markupClipboard,
  parseMarkupClipboard,
  PDF_MARKUP_CLIPBOARD_KEY,
  type PdfMarkupClipboard,
  type PdfPasteTarget,
  pastedMarkups,
  pasteMarkupsMutation,
  readMarkupClipboard,
  textSelectionClipboard,
  clipboardWithAuthor,
  writeMarkupClipboard,
} from './clipboard'
/** The fields clipboard, apart from the markups'. */
export {
  PDF_FIELDS_CLIPBOARD_KEY,
  readFieldsClipboard,
  subscribeFieldsClipboard,
  writeFieldsClipboard,
} from './fields-clipboard'
/** The system clipboard beside it. */
export {
  markupCopyText,
  PASTE_REFUSALS,
  type PdfPasteSource,
  pastedImageFiles,
  pasteSource,
  readClipboardImages,
  systemClipboardReadable,
  writeMarkupCopy,
} from './system-clipboard'
/** Copy as image. */
export {
  COPY_IMAGE_REASONS,
  copyableImageAsset,
  copyImageReason,
  writeImageToClipboard,
} from './copy-image'
/** The page clipboard. */
export {
  pageClipboard,
  parsePageClipboard,
  pastedPagesRequest,
  PDF_PAGE_CLIPBOARD_KEY,
  type PdfPageClipboard,
  readPageClipboard,
  writePageClipboard,
} from './page-clipboard'
