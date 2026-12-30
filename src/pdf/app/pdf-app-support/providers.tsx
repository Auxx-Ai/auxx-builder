/** The provider stack round the PDF app's frame, written once. */
import type { ComponentProps, ContextType, ReactNode } from 'react'
import { GettingStartedProvider } from '../../../shell/ui/getting-started'
import {
  PdfDrawnSlopeArrowContext,
  PdfDrawSlopeArrowContext,
  PdfFieldSourceActionsContext,
} from '../../inspector/field-rows-view'
import { PdfPaperUnitsContext } from '../../inspector/paper-length-field'
import { PdfFieldRowsHostContext } from '../../inspector/rows-table-view'
import { PdfPagePickerSourceContext } from '../page-picker'

export interface PdfAppProvidersProps {
  /** Getting started round everything; null: none (the Shopify target). */
  gettingStarted: Omit<ComponentProps<typeof GettingStartedProvider>, 'children'> | null
  fieldSourceActions: ContextType<typeof PdfFieldSourceActionsContext>
  drawSlopeArrow: ContextType<typeof PdfDrawSlopeArrowContext>
  drawnSlopeArrow: ContextType<typeof PdfDrawnSlopeArrowContext>
  pagesSource: ContextType<typeof PdfPagePickerSourceContext>
  fieldRowsHost: ContextType<typeof PdfFieldRowsHostContext>
  /** Paper size fields follow the frame's units. */
  paperUnits: ContextType<typeof PdfPaperUnitsContext>
  children: ReactNode
}

export function PdfAppProviders({
  gettingStarted,
  fieldSourceActions,
  drawSlopeArrow,
  drawnSlopeArrow,
  pagesSource,
  fieldRowsHost,
  paperUnits,
  children,
}: PdfAppProvidersProps) {
  const app = (
    <PdfFieldSourceActionsContext.Provider value={fieldSourceActions}>
      <PdfDrawSlopeArrowContext.Provider value={drawSlopeArrow}>
        <PdfDrawnSlopeArrowContext.Provider value={drawnSlopeArrow}>
          <PdfPagePickerSourceContext.Provider value={pagesSource}>
            <PdfFieldRowsHostContext.Provider value={fieldRowsHost}>
              <PdfPaperUnitsContext.Provider value={paperUnits}>
                {children}
              </PdfPaperUnitsContext.Provider>
            </PdfFieldRowsHostContext.Provider>
          </PdfPagePickerSourceContext.Provider>
        </PdfDrawnSlopeArrowContext.Provider>
      </PdfDrawSlopeArrowContext.Provider>
    </PdfFieldSourceActionsContext.Provider>
  )
  return gettingStarted ? (
    <GettingStartedProvider {...gettingStarted}>{app}</GettingStartedProvider>
  ) : (
    app
  )
}
