// The business's pay currency: what every job, kickoff, offer and recorded fee is in unless a form says otherwise.
// A business that has not chosen one gets its country's currency, read from its time zone where the zone names one
// country; elsewhere USD, Lodge's first jurisdiction.

const BY_AREA: Record<string, string> = { Australia: 'AUD' }
const BY_ZONE: Record<string, string> = {
  'America/New_York': 'USD', 'America/Chicago': 'USD', 'America/Denver': 'USD', 'America/Los_Angeles': 'USD',
  'America/Phoenix': 'USD', 'America/Anchorage': 'USD', 'America/Detroit': 'USD', 'America/Boise': 'USD', 'Pacific/Honolulu': 'USD',
  'America/Toronto': 'CAD', 'America/Vancouver': 'CAD', 'America/Edmonton': 'CAD', 'America/Winnipeg': 'CAD',
  'America/Halifax': 'CAD', 'America/St_Johns': 'CAD', 'America/Regina': 'CAD',
  'Pacific/Auckland': 'NZD', 'Europe/London': 'GBP', 'Europe/Dublin': 'EUR', 'Europe/Paris': 'EUR', 'Europe/Berlin': 'EUR',
  'Europe/Madrid': 'EUR', 'Europe/Rome': 'EUR', 'Europe/Amsterdam': 'EUR', 'Europe/Brussels': 'EUR', 'Europe/Vienna': 'EUR',
  'Europe/Lisbon': 'EUR', 'Europe/Helsinki': 'EUR', 'Europe/Athens': 'EUR', 'Europe/Zurich': 'CHF', 'Europe/Stockholm': 'SEK',
  'Europe/Oslo': 'NOK', 'Europe/Copenhagen': 'DKK', 'Europe/Warsaw': 'PLN', 'Asia/Singapore': 'SGD', 'Asia/Hong_Kong': 'HKD',
  'Asia/Kolkata': 'INR', 'Asia/Dubai': 'AED', 'Africa/Johannesburg': 'ZAR', 'America/Mexico_City': 'MXN', 'America/Sao_Paulo': 'BRL',
}

/** The currency a business in this time zone most likely pays in, or null where the zone does not say. */
export function zoneCurrency(zone: unknown): string | null {
  if (typeof zone !== 'string') return null
  return BY_ZONE[zone] ?? BY_AREA[zone.split('/')[0]] ?? null
}

/** The business's own currency: the one it saved, else its zone's, else USD. */
export function businessCurrency(business: { currency?: string; timeZone?: string } | null | undefined): string {
  return business?.currency ?? zoneCurrency(business?.timeZone) ?? 'USD'
}
