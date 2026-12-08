import type { reportWeek } from './evaluation'

export type ResearchConsent = { version: 1; granted: boolean; at: number }
export type ResearchTotals = { activeMinutes: number; independent: number; assisted: number }
export const minimumResearchGroup = 5

export function researchContribution(consent: ResearchConsent | undefined, week: ReturnType<typeof reportWeek>, now: number) {
  if (consent?.version !== 1 || !consent.granted || consent.at > now || week.start.getTime() < consent.at || week.end.getTime() > now) return null
  return { activeMinutes: Math.floor(week.activeMs / 60_000), independent: week.independent, assisted: week.assisted }
}

export function researchAggregate(participants: ReadonlyMap<string, ResearchTotals | null>) {
  const totals = { participants: 0, activeMinutes: 0, independent: 0, assisted: 0 }
  for (const item of participants.values()) {
    if (!item) continue
    totals.participants++
    totals.activeMinutes += item.activeMinutes
    totals.independent += item.independent
    totals.assisted += item.assisted
  }
  return totals.participants >= minimumResearchGroup ? totals : null
}
