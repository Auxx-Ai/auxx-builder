/** The library's Bids list: a bid's total as its row shows it. */
const BID_MONEY = new Map<string, Intl.NumberFormat>()
/** A bid total in its currency, whole units. */
export function bidTotal(total: number | undefined, currency = 'USD'): string {
  if (total === undefined) return ''
  let format = BID_MONEY.get(currency)
  if (!format) {
    try {
      format = new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency,
        maximumFractionDigits: 0,
      })
    } catch {
      format = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 })
    }
    BID_MONEY.set(currency, format)
  }
  return format.format(total)
}
