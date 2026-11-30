// The database stores a date and two wall-clock times on that date.
// Convert explicitly zoned ranges to India time before checking for duplicates.
const indiaOffset = 330
const dayMinutes = 1440
const clock = /\d{1,2}(?::\d{2})?\s*(?:am|pm)?/.source
const zone = /(?:IST|India\s+Standard\s+Time|Asia\/(?:Kolkata|Calcutta)|(?:UTC|GMT)(?:\s*[+-]\d{1,2}(?::?\d{2})?)?|[+-]\d{2}:?\d{2}|Z)/.source
const endpoint = '(' + clock + ')\\s*(\\(\\s*' + zone + '\\s*\\)|' + zone + ')?'
const rangePattern = new RegExp('^' + endpoint + '\\s*(?:[-–—]|to)\\s*' + endpoint + '$', 'i')

function offsetMinutes(zoneText: string): number {
  const name = zoneText.replace(/[()\s]/g, '').toUpperCase()
  if (['IST', 'INDIASTANDARDTIME', 'ASIA/KOLKATA', 'ASIA/CALCUTTA'].includes(name)) return indiaOffset
  if (['UTC', 'GMT', 'Z'].includes(name)) return 0
  const offset = name.match(/^(?:UTC|GMT)?([+-])(\d{1,2})(?::?(\d{2}))?$/)
  if (!offset) return NaN
  const hours = Number(offset[2])
  const minutes = Number(offset[3] ?? 0)
  if (minutes > 59 || hours * 60 + minutes > 14 * 60) return NaN
  return (hours * 60 + minutes) * (offset[1] === '-' ? -1 : 1)
}

function readClock(text: string) {
  const match = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(text.trim())
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2] ?? 0)
  const period = match[3]?.toLowerCase()
  if (minute > 59 || hour > 23 || (period && (hour < 1 || hour > 12))) return null
  return { hour, minute, period }
}

function wallMinutes(hour: number, minute: number, period?: string) {
  if (period && hour >= 1 && hour <= 12) hour = hour % 12 + (period === 'pm' ? 12 : 0)
  return hour * 60 + minute
}

function timeString(minutes: number) {
  return [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':')
}

export function parseBulkTimeRange(value: string, date: string, defaultZone?: string) {
  const invalid = (error: string) => ({ date, start: '', end: '', minutes: 0, hasZone: false, error })
  const range = rangePattern.exec(value.trim().replace(/−/g, '-'))
  if (!range) return invalid('Use a time range such as 6:00–7:00pm IST. For other zones, use UTC or a UTC offset.')
  const [, startText, startZone, endText, endZone] = range
  const startClock = readClock(startText)
  const endClock = readClock(endText)
  if (!startClock || !endClock) return invalid('Check the hours and minutes in the time range.')

  let start = wallMinutes(startClock.hour, startClock.minute, startClock.period ?? endClock.period)
  let end = wallMinutes(endClock.hour, endClock.minute, endClock.period ?? startClock.period)
  // A single period can cover a range that crosses noon, e.g. 11:00–12:00pm.
  if (end < start) {
    if (!startClock.period && endClock.period && startClock.hour >= 1 && startClock.hour <= 12 && start >= 720) start -= 720
    else if (!endClock.period && startClock.period && endClock.hour >= 1 && endClock.hour <= 12 && end < 720) end += 720
  }
  if (end <= start) return invalid('End time must be after start time on the class date.')
  const sharedZone = endZone || startZone || defaultZone
  if (sharedZone) {
    const offset = offsetMinutes(sharedZone)
    if (!Number.isFinite(offset)) return invalid('Check the timezone offset, for example UTC+05:30.')
    if (startZone && offsetMinutes(startZone) !== offset) return invalid('Use the same timezone for both times.')
    start += indiaOffset - offset
    end += indiaOffset - offset
    const dayShift = Math.floor(start / dayMinutes)
    if (dayShift !== Math.floor(end / dayMinutes)) return invalid('This class crosses midnight in India. Enter separate daytime ranges.')
    if (dayShift && date) {
      const classDate = new Date(date + 'T00:00:00Z')
      classDate.setUTCDate(classDate.getUTCDate() + dayShift)
      date = classDate.toISOString().slice(0, 10)
    }
    start -= dayShift * dayMinutes
    end -= dayShift * dayMinutes
  }
  return { date, start: timeString(start), end: timeString(end), minutes: end - start, hasZone: Boolean(sharedZone), error: '' }
}

export function parseBulkTimeRanges(value: string, date: string) {
  const parts = value.trim().replace(/−/g, '-').split(/\s+and\s+/i)
  // A timezone after the final session can label the whole Time line.
  const trailingZone = rangePattern.exec(parts[parts.length - 1])?.[4]
  return parts.map(part => parseBulkTimeRange(part, date, trailingZone))
}
