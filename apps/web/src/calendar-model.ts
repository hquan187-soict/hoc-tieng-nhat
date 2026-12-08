export type StudyTask = { id: string; title: string; startsAt: number }
export const forecastWindows = [7, 14, 30, 90] as const

function addDays(date: Date, days: number) {
  const next = new Date(date)
  next.setDate(next.getDate() + days)
  return next
}

export function forecast(dueDates: number[], now: Date) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return forecastWindows.map((days) => ({
    days,
    count: dueDates.filter((due) => due < addDays(start, days).getTime()).length,
  }))
}

export function calendarRange(anchor: Date, view: 'week' | 'month') {
  const start = new Date(anchor.getFullYear(), anchor.getMonth(), view === 'month' ? 1 : anchor.getDate())
  if (view === 'week') start.setDate(start.getDate() - (start.getDay() + 6) % 7)
  const end = view === 'week' ? addDays(start, 7) : new Date(start.getFullYear(), start.getMonth() + 1, 1)
  return { start, end }
}

function calendarTime(ms: number) {
  return new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z'
}

function fold(line: string) {
  const encoder = new TextEncoder()
  let result = ''
  let octets = 0
  for (const character of line) {
    const length = encoder.encode(character).length
    if (octets + length > 75) {
      result += '\r\n '
      octets = 1
    }
    result += character
    octets += length
  }
  return result
}

export function studyCalendarFile(tasks: StudyTask[], now: Date) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Hoc Tieng Nhat//Lich hoc//VI']
  for (const task of tasks) {
    const summary = task.title.replace(/[\\;,]/g, '\\$&').replace(/\r\n|\r|\n/g, '\\n')
    lines.push('BEGIN:VEVENT', `UID:${task.id}@hoctiengnhat.local`, `DTSTAMP:${calendarTime(now.getTime())}`,
      `DTSTART:${calendarTime(task.startsAt)}`, `SUMMARY:${summary}`, 'END:VEVENT')
  }
  return [...lines, 'END:VCALENDAR', ''].map(fold).join('\r\n')
}
