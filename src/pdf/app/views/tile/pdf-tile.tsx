/**
 * A PDF workspace tile: replaces the root's `renderPresentation`. It reads the results board for
 * what the features publish and takes the rest from the root as props; the entries in
 * `pdf-tile-entries.tsx` pick what it shows.
 */
import { usePdfAppRuntime } from '../../runtime/react/use-pdf-app'
import { renderPdfTile } from './pdf-tile-entries'
import { type PdfTileProps, pdfTileBoardInput } from './tile-input'

export function PdfTile({ identity, ...props }: PdfTileProps) {
  const runtime = usePdfAppRuntime()
  return renderPdfTile(identity, { ...pdfTileBoardInput(runtime), ...props })
}
