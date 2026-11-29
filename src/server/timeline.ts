// The commits of the last days, counted by day, for the line the reader drags across to pick a span. Merges are
// counted apart, since the commits a merge brings are counted themselves. A day is a day in UTC, as in a change
// asked for as "since:2026-11-01", so a span picked here asks for the same commits there.
import type { Repository } from '../repo/index.ts'

export type TimelineDay = { day: string; commits: number; merges: number }

const DAY_MS = 86_400_000
export const TIMELINE_DAYS = { fewest: 1, most: 3650, unasked: 90 } as const

// One entry for each day that has a commit, oldest first. too-large: the span holds more commits than git can list.
export async function timelineOf(
	repo: Repository,
	days: number,
	now: Date,
	signal?: AbortSignal,
): Promise<{ kind: 'ok'; days: TimelineDay[] } | { kind: 'too-large' }> {
	const head = await repo.resolve('HEAD', signal)
	if (head.kind !== 'ok') return { kind: 'ok', days: [] }
	const start = new Date(now.getTime() - days * DAY_MS).toISOString()
	const landed = await repo.landedSince(head.commit, start, signal)
	if (landed.kind === 'too-large') return { kind: 'too-large' }
	const byDay = new Map<string, TimelineDay>()
	for (const commit of landed.commits) {
		if (commit.date < start) continue
		const day = commit.date.slice(0, 10)
		const entry = byDay.get(day) ?? { day, commits: 0, merges: 0 }
		if (commit.parents.length > 1) entry.merges += 1
		else entry.commits += 1
		byDay.set(day, entry)
	}
	return { kind: 'ok', days: [...byDay.values()].toSorted((a, b) => a.day.localeCompare(b.day)) }
}
