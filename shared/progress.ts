import { done, finished, habitSeries, periodEnded, scheduled, type Item } from './model.js'

type Run = { first: number; count: number }
type RecordRun = { item: Item; count: number; start: string; end: string }

// A return needs an earlier mark and an actual gap in the planned schedule.
// The open day, weekends outside that schedule and time in the archive do not count.
export function returnStatus(item: Item, today: string, run = habitSeries(item, today).next().value) {
  if (!run?.first || item.archived || periodEnded(item, today)) return
  if (run.count === 1 && done(item, today)) return 'returned'
  if (run.count === 0 && scheduled(item, today)) return 'ready'
}

function better(record: RecordRun | undefined, item: Item, run: Run) {
  if (!run.count || (record && record.count > run.count)) return record
  const end = item.log[run.first + run.count - 1].date
  if (record && record.count === run.count && record.end >= end) return record
  return { item, count: run.count, start: item.log[run.first].date, end }
}

export function personalRecord(item: Item, through: string, today: string) {
  let record: RecordRun | undefined
  for (const run of habitSeries(item, through, today)) record = better(record, item, run)
  return record
}

// A routine continues after its first milestone. A corrected log can move
// the date of the milestone, even if the total still exceeds the threshold.
export function habitMilestone(item: Item, through: string) {
  if (item.kind !== 'habit' || item.challenge) return
  const date = item.log[item.target - 1]?.date
  return date && date <= through ? date : undefined
}

// Derived solely from the signed-in person's history. Replaying a write,
// correcting an old date or changing the schedule needs no stored badge state.
export function practiceSummary(items: Item[], today: string) {
  const days = new Set<string>()
  const returns = new Set<string>()
  let current = 0
  let challenges = 0
  let record: RecordRun | undefined
  let latestHabit: { item: Item; date: string } | undefined
  let resume: Item | undefined
  let returned: Item | undefined
  for (const item of items) {
    if (item.kind === 'task' && !item.challenge) continue
    const date = habitMilestone(item, today)
    if (date && (!latestHabit || date > latestHabit.date)) latestHabit = { item, date }
    for (const mark of item.log) {
      if (mark.date > today) break
      days.add(mark.date)
    }
    const complete = !!item.challenge && finished(item)
    if (complete) challenges++
    let latest = true
    for (const run of habitSeries(item, today)) {
      if (latest) {
        latest = false
        if (!item.archived && !complete && !periodEnded(item, today))
          current = Math.max(current, run.count)
        const status = returnStatus(item, today, run)
        if (status === 'returned') returned ??= item
        if (status === 'ready' && (!resume || item.log.at(-1)!.date > resume.log.at(-1)!.date))
          resume = item
      }
      if (run.first > 0 && run.count) returns.add(item.log[run.first].date)
      record = better(record, item, run)
    }
  }
  return { days, current, record, latestHabit, challenges, returns, resume, returned }
}
