import { expect, it } from 'vitest'
import { dialogSidebarPhoneGroups } from './dialog-sidebar-phone'

it('heads the phone picker only when that leaves no item out', () => {
  const groups = [
    { id: 'rooms', label: 'Rooms' },
    { id: 'areas', label: 'Areas' },
    { id: 'empty', label: 'Empty' },
  ]
  const rooms = { group: 'rooms' }
  const areas = { group: 'areas' }
  expect(dialogSidebarPhoneGroups([rooms, areas], groups)).toEqual(groups.slice(0, 2))
  // A select with headings draws only the items under one.
  expect(dialogSidebarPhoneGroups([rooms, areas, {}], groups)).toBeUndefined()
  expect(dialogSidebarPhoneGroups([rooms], groups)).toBeUndefined()
})
