import { PDF_ONLY } from '../../config/app-edition'
import { featureFlag } from '../../config/feature-flags'

const DOCUMENTS = { name: 'Auxx documents', extensions: ['auxx'] }
const PDFS = { name: 'PDF', extensions: ['pdf'] }

/** IFC files, while their import is on. */
const IFC = featureFlag('ifcImport') ? ['ifc', 'ifczip'] : []

/** The file kinds File › Open offers; Auxx PDF as its own app opens no Revit or AutoCAD files. */
export const OPEN_FILTERS = PDF_ONLY
  ? [{ name: 'Auxx documents and PDFs', extensions: ['auxx', 'pdf'] }, DOCUMENTS, PDFS]
  : [
      {
        name: 'Auxx documents, PDFs, Revit files and AutoCAD drawings',
        extensions: ['auxx', 'pdf', 'rvt', 'rte', 'rfa', 'dwg', ...IFC],
      },
      DOCUMENTS,
      PDFS,
      { name: 'Revit project, template or family', extensions: ['rvt', 'rte', 'rfa'] },
      { name: 'AutoCAD drawing', extensions: ['dwg'] },
      ...(IFC.length ? [{ name: 'IFC file', extensions: IFC }] : []),
    ]
