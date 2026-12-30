import { openSelectionFilterPopover } from '../../ui/selection-tree/filter-popover'
import type { PdfActionDefinition, PdfActionState } from './actions'

const NO_DOCUMENT = 'Open a PDF first'

export function pdfSelectionFilterActions(
  modifyingReason: (s: PdfActionState) => string | null,
): readonly PdfActionDefinition[] {
  return [
    {
      id: 'select-all',
      command: 'select-all',
      agentSafe: true,
      menu: 'Edit',
      label: 'Select All',
      bindings: [{ chord: 'sa' }, { mod: true, key: 'a' }],
      help: {
        text: 'Select every markup of the current page; with Select text, all its text',
      },
      icon: 'select-all',
      surfaces: ['menu', 'context'],
      disabled: (s) => !s.hasDocument || s.pageIndex === null || !!s.modifying,
      disabledReason: (s) => (!s.hasDocument ? NO_DOCUMENT : modifyingReason(s)),
      run: (rt) => (rt.text.active() ? rt.text.selectAll() : rt.edit.selectAll()),
    },
    {
      id: 'filter-selection',
      menu: 'Edit',
      label: 'Filter selection',
      bindings: [{ chord: 'fs' }],
      help: { text: 'Filter the current selection by category, type or item' },
      surfaces: ['menu'],
      disabled: (s) => !s.hasDocument || s.selectionCount === 0,
      disabledReason: (s) =>
        !s.hasDocument ? NO_DOCUMENT : s.selectionCount === 0 ? 'Select markups first' : null,
      run: () => openSelectionFilterPopover('pdf'),
    },
  ]
}
