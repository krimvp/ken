// What the page shows of ken's own record of the reader: where the file of what they looked at is, the newest things
// ken recorded there and in the map, and when they last looked. Each sentence is built by code from one line, so the
// reader can check it against the file.
import { under } from '../../layout/index.ts'
import type { Evidence, Known, SeenLine, SeenRead, TopicState } from '../../map/index.ts'
import type { Topic } from '../../record/index.ts'

// did is the line's did, or the evidence of a map line. at is a moment, or a day for a map line, which keeps no time.
// part is the top-level part the line counts for, null when it counts for none. topic is the topic of a map line,
// null for a line on what the reader looked at: the page takes back the first by its topic and the second by its at.
export type Learned = { at: string; did: string; part: string | null; topic: string | null; text: string }

export type ReaderView = { file: string; learned: Learned[]; lastVisit: string | null; problems: string[] }

type Part = { name: string; paths: string[] }

const MOST = 20
// A gap this long between two lines ends a visit.
const VISIT_MS = 30 * 60 * 1000

const LOOKED: Record<Exclude<SeenLine['did'], 'set'>, (where: string) => string> = {
	opened: (where) => `You opened ${where}.`,
	read: (where) => `You read about ${where}.`,
	code: (where) => `You opened the code of ${where}.`,
	said: (where) => `You said you know ${where}.`,
	forgot: (where) => `You said you do not know ${where}.`,
	change: (where) => `You walked through a change in ${where}.`,
}

const SET: Record<Known, (where: string) => string> = {
	new: (where) => `You said ${where} is new to you.`,
	seen: (where) => `You said you have only seen ${where}.`,
	read: (where) => `You said you have read about ${where}.`,
	code: (where) => `You said you have read the code of ${where}.`,
	said: (where) => `You said you know ${where}.`,
}

const SIGNALLED: Record<Evidence, (topic: string) => string> = {
	asked: (topic) => `You asked ken about ${topic}.`,
	read: (topic) => `You found the answer on ${topic} too much.`,
	said: (topic) => `You said you know ${topic}.`,
	wrote: (topic) => `You wrote ${topic} by hand.`,
	forgot: (topic) => `You said you do not know ${topic} any more.`,
	toured: (topic) => `You met ${topic} on a tour.`,
}

// The last line of the visit before this one, or null on a first visit. This visit runs back from now through the
// lines no more than VISIT_MS apart, so a long visit stays one visit.
export function lastVisit(lines: SeenLine[], now: Date): SeenLine | null {
	let after = now.getTime()
	for (const line of lines.toSorted((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))) {
		if (after - Date.parse(line.at) > VISIT_MS) return line
		after = Date.parse(line.at)
	}
	return null
}

// states is the map read now, which holds the newest line of each topic. parts are the top-level parts.
export function readerView(
	file: string,
	seen: SeenRead,
	map: { states: TopicState[]; problems: string[] },
	topics: Topic[],
	parts: Part[],
	now: Date,
): ReaderView {
	const holds = (paths: string[]) =>
		parts.find((part) => paths.some((file) => part.paths.some((place) => under(file, place))))
	const looked = seen.lines.map((line) => {
		const part = holds(line.paths)?.name ?? null
		const [first = '', ...more] = line.paths
		const where = part ?? (more.length === 0 ? first : `${first} and ${more.length} more`)
		const text = line.did === 'set' ? SET[line.level](where) : LOOKED[line.did](where)
		return { at: line.at, did: line.did, part, topic: null, text }
	})
	const signalled = map.states.flatMap((state) => {
		const quoted = topics.find((topic) => topic.name === state.topic)?.quotes.flatMap((quote) => quote.path ?? [])
		const part = holds(quoted ?? [])?.name ?? null
		const shorter = state.shorterSince
			? [
					{
						at: state.shorterSince,
						did: 'shorter',
						part,
						topic: state.topic,
						text: `You asked for shorter replies on ${state.topic}.`,
					},
				]
			: []
		if (state.kind === 'never-met') return shorter
		const { date, evidence } = state.entry
		// "I know this part" on a tour stop writes a line on the part and a map line on the topic of its name. One
		// press is one line here: the part's.
		const pressed = (line: Learned) => line.did === 'said' && line.part === state.topic && line.at.startsWith(date)
		if (evidence === 'said' && looked.some(pressed)) return shorter
		return [...shorter, { at: date, did: evidence, part, topic: state.topic, text: SIGNALLED[evidence](state.topic) }]
	})
	const learned = [...looked, ...signalled].toSorted((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
	return {
		file,
		learned: learned.slice(0, MOST),
		lastVisit: lastVisit(seen.lines, now)?.at ?? null,
		problems: [...seen.problems, ...map.problems],
	}
}
