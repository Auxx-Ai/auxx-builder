import { PDF_ONLY } from '../../config/app-edition'

const DOCUMENTS = { name: 'Auxx documents', extensions: ['auxx'] }
const PDFS = { name: 'PDF', extensions: ['pdf'] }

/** The file kinds File › Open offers; Auxx PDF as its own app opens no Revit or AutoCAD files. */
export const OPEN_FILTERS = PDF_ONLY
  ? [{ name: 'Auxx documents and PDFs', extensions: ['auxx', 'pdf'] }, DOCUMENTS, PDFS]
  : [
      {
        name: 'Auxx documents, PDFs, Revit files and AutoCAD drawings',
        extensions: ['auxx', 'pdf', 'rvt', 'rte', 'rfa', 'dwg'],
      },
      DOCUMENTS,
      PDFS,
      { name: 'Revit project, template or family', extensions: ['rvt', 'rte', 'rfa'] },
      { name: 'AutoCAD drawing', extensions: ['dwg'] },
    ]
