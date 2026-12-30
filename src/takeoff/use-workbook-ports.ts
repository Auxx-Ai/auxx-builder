import { useEffect, useState } from 'react'
import { takeoffPorts } from './contract/ports'
import { isWorkbookPorts, type TakeoffWorkbookPorts } from './workbook-ports'

/** The workbook's ports once the router has lent them; null before, or where none are lent. */
export function useWorkbookPorts(): TakeoffWorkbookPorts | null {
  const [ports, setPorts] = useState<TakeoffWorkbookPorts | null>(null)
  useEffect(() => {
    let current = true
    void takeoffPorts().then((lent) => {
      if (current && isWorkbookPorts(lent)) setPorts(lent)
    })
    return () => {
      current = false
    }
  }, [])
  return ports
}
