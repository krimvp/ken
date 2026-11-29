// The one way a card reaches the reader. The model writes its reply in words and calls show with the cards that need
// proof. Each card is checked alone (see checkCard). One that fails goes back to the model with its problems, and the
// words and the other cards stand. A question allows MAX_SENT_BACK cards sent back, so a model that cannot quote stops
// trying and says the rest in words. The risks of a change are held for the second look (see risk-pass.ts).
import { createHash } from 'node:crypto'
import type { JsonObject, JsonValue, Skill, Tool } from 'aigent/plugin'
import type { ChangedHunk, Quote, QuoteSources } from '../../checks/index.ts'
import {
	CARDINALITIES,
	checkViews,
	DIAGRAM_BOUNDS,
	DIAGRAM_KINDS,
	type DiagramDraft,
	LAYOUT_BOUNDS,
	type LayoutDraft,
	onlyComments,
	type Views,
	viewsDraft,
} from '../../diagram/index.ts'
import type { ReplyKind, UnderstandingMap } from '../../map/index.ts'
import { RECORD_LIMITS, type RecordStore, sameName, textProblem, UNDO } from '../../record/index.ts'
import { type Range, type Repository, resolveRange } from '../../repo/index.ts'
import { type BriefDraft, briefSchema, readBrief } from '../brief/brief-schema.ts'
import { type Shorten, shortenBrief } from '../brief/shorten-lines.ts'
import type { ChatEvent } from '../chat-event.ts'
import { scopeProblem } from '../tools/exploration-tools.ts'
import { readArgs, refuse, reply, short } from '../tools/tool-edge.ts'
import { readViews, viewsSchema } from '../views/views-schema.ts'
import { type CardContext, type CardDraft, changedHunks, checkCard } from './check-card.ts'
import { allowJsonText, readJsonText } from './json-text.ts'
import { type Card, type Item, type Risk, type Tour, type Want, WEIGHTS } from './reply.ts'

export const MAX_SENT_BACK = 6
// The most words a step of a change asks for. It sits beside the picture and the diff, and a longer one pushed the
// picture off the screen.
export const STEP_WORDS = 40

// What show checks against and what the end of a reply writes to. map is the reader's understanding map: a reply marks
// the topics it names as asked there. project reads the project's own git, without ken's snapshots, for the draft rule
// in recordReply.
export type Gate = {
	sources: QuoteSources
	store: RecordStore
	project: Repository
	map: UnderstandingMap | null
}

// What one question has seen of show. asked is false for a note ken writes by itself in live mode and for the briefs
// of a tour: they get no second look. replyKind is what the reply was, from which the reader's map decides what it
// learns. scope is the change the reply is about. Cards that passed wait in
// pending until their turn ends, so they follow that turn's words. held is the risks of a change that passed, waiting
// for the second look. shown holds a hash of each card the reader has, so the same card twice shows once. step is
// "risks" while the second look runs, and passRejections counts the revisions it refused. tour is the parts the
// question asks ken to explain, each as a brief, which the reader's map learns from the page as the reader reaches
// them. view is the level the reader asked to see another way, with their words, which ken keeps with a layout the
// reply shows for that level. want is what the reader asked of a change through its lens, or null. answers is the
// question about one concept that the reply answers as a brief, or null.
// views is what ken took of "In its world" and "Where it runs" in this reply, kept with the top level when it ends.
// typed is true when the round starts from the reader's own words. The reader notes keep a note of the model's only
// then (see NoteBy in the map). read counts the lines of files the model read
// against the most a brief may read, or is null when the question has no such limit.
export type Round = {
	asked: boolean
	replyKind: ReplyKind
	typed: boolean
	tour: Tour | null
	view: { within: string[]; text: string } | null
	want: Want | null
	answers: { concept: string; text: string } | null
	views: Views | null
	step: 'talk' | 'risks'
	passRejections: number
	scope: { range: Range; work: string | null; hunks: Promise<ChangedHunk[]> | null } | null
	items: Item[]
	pending: Item[]
	held: Risk[]
	sentBack: number
	shown: Set<string>
	read: { used: number; most: number } | null
	emit: (event: ChatEvent) => void
}

// How a question is asked, which decides what its round starts with. question: the reader typed it, or a lens wrote
// it. note: ken writes by itself in live mode, about the change range, which tells the reader's map nothing; committed
// is false for work in the working tree that ken copied into a snapshot. explain: the briefs of the parts
// of a level, or of one of them, which tells the map nothing either, since the page marks each part as the reader
// reaches it. change: a question about one change that plain code picked, so the reply is about that range whether or
// not the model sends a scope, with what the reader wants of it. answer: a question about one concept, which the
// reader pressed or typed in its brief, answered as a brief; paths are the files and folders it is about (the part's,
// or the files whose quoted lines changed since its brief), and typed is true when the reader typed it.
// view: the reader asked, in the words of text, for another way to show the level whose paths are within. parts: the
// main parts of a level, named from what ken wrote of it. views: the drawings of where the project runs.
export type QuestionFocus = (
	| { path: string; commit: string; start: number; end: number }
	| { view: 'parts' | 'world' | 'runtime'; commit: string; concepts: string[]; earlier: boolean }
) & { part?: { id: string; name: string } }

export type Asking =
	| { kind: 'question'; focus?: QuestionFocus; after?: { id: string; thread: string; opening: string } | null }
	| { kind: 'parts'; within: string[]; parts: { name: string; paths: string[] }[] }
	| { kind: 'views' }
	| { kind: 'note'; range: Range; committed: boolean }
	| { kind: 'explain'; tour: Tour }
	| { kind: 'answer'; concept: string; text: string; paths: string[]; typed?: boolean }
	| { kind: 'change'; range: Range; want: Want }
	| { kind: 'view'; within: string[]; text: string }

export function freshRound(as: Asking, emit: Round['emit']): Round {
	return {
		asked: as.kind !== 'note' && as.kind !== 'explain',
		replyKind: as.kind === 'explain' ? 'tour' : as.kind === 'note' ? 'live-note' : 'answer',
		typed: as.kind === 'question' || as.kind === 'view' || (as.kind === 'answer' && as.typed === true),
		tour: as.kind === 'explain' ? as.tour : null,
		view: as.kind === 'view' ? { within: as.within, text: as.text } : null,
		want: as.kind === 'change' ? as.want : null,
		answers: as.kind === 'answer' ? { concept: as.concept, text: as.text } : null,
		views: null,
		step: 'talk',
		passRejections: 0,
		scope: as.kind === 'change' || as.kind === 'note' ? { range: as.range, work: null, hunks: null } : null,
		items: [],
		pending: [],
		held: [],
		sentBack: 0,
		shown: new Set(),
		read: null,
		emit,
	}
}

// A reply that explains several parts sends a brief for each, so each part has its own cards to send back, and the two
// drawings of where the project runs have many items, so they get two more sets.
function sentBackLimit(round: Round): number {
	return MAX_SENT_BACK * (Math.max(1, round.tour?.stops.length ?? 1) + (round.views ? 2 : 0))
}

function spent(round: Round): string {
	return `ken has sent back ${sentBackLimit(round)} cards in this reply and checks no more. Say the rest in words, and say which points you could not quote.`
}

// The fields of show a lens offers (see lens/lens.ts). Every request sends the schema again, so a lens that sends only
// a brief sees only the brief. The offered schema leaves other fields open and show reads every field it takes, so a
// provider that still sends a tour stop as a step and its claims is checked as it always was.
export type ShowField = keyof typeof SHOW_SCHEMA.properties

// shorten asks the model, in a small request of its own, for a brief's line that has too many words (see
// shorten-lines.ts).
export function showTool(
	gate: Gate,
	round: () => Round,
	{
		fields,
		shorten,
		formats,
	}: { fields?: readonly ShowField[]; shorten?: Shorten; formats?: ReturnType<typeof showFormats> } = {},
): Tool {
	const brief = fields?.includes('brief') === true
	const noTopics = fields !== undefined && !fields.includes('topics')
	return {
		name: 'show',
		description: brief
			? 'Show the reader the brief the question asks for, with its checked quotes.'
			: 'Show the reader cards that prove what you say: claims, decisions, risks, diagrams, topics, the parts of the project and the brief of a part, each with the exact lines it rests on. ken checks each card alone against git and shows it after the words you write in this turn. A card that fails comes back with its problems, and the reader sees nothing of it. Every field is optional.',
		parameters: allowJsonText(fields ? offered(fields) : (formats?.schema ?? SHOW_SCHEMA)),
		async execute(args, ctx) {
			const current = round()
			if (current.sentBack >= sentBackLimit(current)) return refuse(spent(current))
			const read = readJsonText(SHOW_SCHEMA, args)
			if (read.kind === 'refused') return refuse(nothingShown(read.problems))
			const raw = read.args
			if (raw.scope !== undefined) {
				const problem = await setScope(gate, current, objectOf(raw.scope), ctx.signal)
				if (problem) return refuse(nothingShown([problem]))
			}
			const lines: string[] = []
			if (raw.step !== undefined && raw.brief !== undefined) {
				return refuse(nothingShown(['Send a step or a brief in one call, not both.']))
			}
			const sent =
				raw.brief === undefined
					? null
					: shorten
						? await shortenBrief(objectOf(raw.brief), shorten, ctx.signal)
						: { brief: objectOf(raw.brief), said: [] }
			const brief = sent ? readBrief(sent.brief, quoteOf) : null
			// A brief is a step whose text is its one line: the cards of this call are its things to know and its terms.
			const step = brief
				? { number: brief.number, text: brief.line, questions: brief.questions }
				: raw.step === undefined
					? null
					: stepOf(objectOf(raw.step))
			if (step) {
				const what = brief ? 'Brief' : 'Step'
				const long = textProblem(brief ? 'The line of the brief' : 'The step text', step.text, RECORD_LIMITS.reason)
				if (long) return refuse(nothingShown([long]))
				const stops = current.answers ? 1 : current.tour?.stops.length
				if (stops !== undefined && step.number > stops) {
					const asked = stops === 1 ? 'for 1 part' : `for ${stops} parts`
					return refuse(nothingShown([`The question asks ${asked}, so there is no number ${step.number}.`]))
				}
				const steps = [...current.items, ...current.pending].flatMap((item) =>
					item.kind === 'step' ? [item.number] : [],
				)
				if (steps.includes(step.number))
					lines.push(`${what} ${step.number} was shown already. What this call sends joins it.`)
				else {
					current.pending.push({ kind: 'step', ...step })
					lines.push(`${what} ${step.number} shown, with what passes of this call.`)
				}
				lines.push(...(brief?.left ?? []), ...(sent?.said ?? []))
			}
			if (raw.work !== undefined) {
				const title = readArgs(objectOf(raw.work), 'show work').text('title')
				const long = textProblem('The work title', title, RECORD_LIMITS.title)
				if (long) lines.push(`${long} ken stored no title: send work again.`)
				else if (current.scope) current.scope.work = title
				else lines.push('work needs scope, the range of commits the piece of work covers, so ken stored no title.')
			}
			const context = contextOf(gate, current)
			// Topics are checked first, so a card may name a topic of this call only once that topic has passed.
			const known = [
				...(await topicNames(gate.store)),
				...cardsShown(current).flatMap((card) => (card.kind === 'topic' ? [card.topic.name] : [])),
			]
			const drafts = [...draftsOf(raw, current.scope?.range.head), ...(brief ? briefDrafts(brief) : [])].map(
				(draft, at) => ({ ...draft, at }),
			)
			const topicsFirst = [...drafts].sort((a, b) => Number(b.kind === 'topic') - Number(a.kind === 'topic'))
			const passed: Card[] = []
			for (const { at, where, parse, term } of topicsFirst) {
				if (current.sentBack >= sentBackLimit(current)) {
					lines.push(`${where} was not checked. ${spent(current)}`)
					continue
				}
				const problems: string[] = []
				const draft = parse(problems)
				// A lens that offers no topics, such as a live note, has no tool to look one up. A topic its card names that
				// the record lacks is left off the card: sending the card back for it would cost a turn for nothing.
				if (noTopics && 'topic' in draft.draft && typeof draft.draft.topic === 'string') {
					const named = draft.draft.topic
					if (!known.some((name) => sameName(name, named))) delete draft.draft.topic
				}
				const topic = 'topic' in draft.draft ? draft.draft.topic : undefined
				// The reader opens what explains a part to read the part's code, and a comment is not code.
				if (
					current.tour &&
					step &&
					draft.kind === 'claim' &&
					draft.draft.quotes.length > 0 &&
					draft.draft.quotes.every(({ text }) => onlyComments(text))
				) {
					problems.push(
						`${where} quotes only comments. Quote the code where the work happens, such as a loop, a check, a table or the body of the entry function.`,
					)
				}
				// One name means one thing: a term the reply or the record already holds keeps the meaning it has there.
				if (term && draft.kind === 'topic' && problems.length === 0) {
					const { name, note } = draft.draft
					if (current.tour?.stops.some((stop) => sameName(stop.name, name))) {
						lines.push(`${where} names the part ${name}, which has a brief of its own, so this brief leaves it out.`)
						continue
					}
					const held = await heldTerm(gate.store, [...cardsShown(current), ...passed.filter(Boolean)], name, note)
					if (held) {
						const id = cardId(held, step)
						if (!current.shown.has(id)) passed[at] = held
						current.shown.add(id)
						continue
					}
				}
				if (draft.kind === 'layout') problems.push(...(await namedAsAround(gate.store, draft.draft, where)))
				if (topic !== undefined && !known.some((name) => sameName(name, topic))) {
					problems.push(
						`${where} names the topic "${topic}", which is neither in the record nor a topic shown in this reply. Use the name the index gives, send the topic, or leave topic out.`,
					)
				}
				const checked = problems.length > 0 ? null : await checkCard(context, draft, where, ctx.signal)
				// The record keeps one topic per name, so a topic it would refuse goes back now, with the one to reuse.
				if (checked?.kind === 'ok' && draft.kind === 'topic') {
					const { name, quotes, replaces } = draft.draft
					const stored = await gate.store.check({ kind: 'topic', name, quotes, replaces: replaces ?? undefined })
					if (stored.kind === 'refused') problems.push(...stored.problems.map((problem) => `${where}: ${problem}`))
				}
				if (checked === null || checked.kind === 'refused' || problems.length > 0) {
					const said = checked?.kind === 'refused' ? checked.problems : problems
					current.sentBack += 1
					current.emit({ kind: 'step', step: { kind: 'sent-back', what: where, problems: said } })
					lines.push(`${where} sent back. The reader saw nothing of it.`, ...said.map((problem) => `- ${problem}`))
					continue
				}
				const { card } = checked
				// The reader's own words go with the picture they asked for. Plain code sets them: the model has no field.
				if (card.kind === 'layout' && current.view?.within.join('\n') === card.layout.within.join('\n')) {
					card.layout.asked = current.view.text
				}
				const id = cardId(card, brief ? step : null)
				if (current.shown.has(id)) {
					lines.push(`${where} was shown already.`)
					continue
				}
				current.shown.add(id)
				if (card.kind === 'layout') {
					// The level sent again, most often with an arrow fixed, takes the place of the one this reply showed before. The
					// same level sent again unchanged never gets here, so it keeps its card.
					const earlier = (item: Item) =>
						item.kind === 'card' &&
						item.card.kind === 'layout' &&
						item.card.layout.within.join('\n') === card.layout.within.join('\n')
					current.items = current.items.filter((item) => !earlier(item))
					current.pending = current.pending.filter((item) => !earlier(item))
				}
				const leftOut = checked.leftOut ?? []
				if (leftOut.length > 0) {
					current.sentBack += 1
					current.emit({ kind: 'step', step: { kind: 'sent-back', what: 'An arrow of the layout', problems: leftOut } })
					lines.push(
						`${where} is shown with its parts, without the arrows below. Send it again with them fixed only where the reader needs the arrow: no arrow is a guess.`,
						...leftOut.map((problem) => `- ${problem}`),
					)
				}
				if (card.kind === 'topic') known.push(card.topic.name)
				passed[at] = card
			}
			lines.push(...(await showViews(gate, current, raw.views, passed, ctx.signal)))
			const shown: string[] = []
			const held: string[] = []
			for (const [at, card] of passed.entries()) {
				if (!card) continue
				const where = drafts[at]?.where ?? ''
				// Risks of a change come when the reader asks for them, most often after the record already holds the change,
				// so they get the second look whatever the record holds. One sent during that look shows as it is.
				if (card.kind === 'risk' && current.asked && current.scope && current.step === 'talk') {
					current.held.push(card.risk)
					held.push(where)
				} else {
					current.pending.push({ kind: 'card', card, ...(step ? { step: step.number } : {}) })
					shown.push(where)
				}
			}
			const head = [
				...(shown.length > 0
					? [
							`Shown: ${shown.join(', ')}. The reader sees them after the words you wrote with this call, so do not write those words again.`,
						]
					: []),
				...(held.length > 0
					? [`Held for a second look: ${held.join(', ')}. ken asks you about them when your reply ends.`]
					: []),
				...(current.scope && raw.scope !== undefined
					? [`The reply is about ${short(current.scope.range.base)}..${short(current.scope.range.head)}.`]
					: []),
			]
			if (current.scope?.work && !cardsShown(current).some((card) => card.kind === 'claim')) {
				lines.push(
					`ken stores the piece of work "${current.scope.work}" only with at least one claim, and this reply shows none yet.`,
				)
			}
			const fix = lines.some((line) => line.includes('sent back'))
				? ['Fix a card that came back and send it again, or say the point in words and say you could not quote it.']
				: []
			const text = [...head, ...lines, ...fix].join('\n')
			return text === '' ? reply('Nothing to show.') : reply(text)
		},
	}
}

// What this call sends of the drawings joins what the reply holds. A layout of the top level that passed in this call
// names the parts again, so what the reply holds is checked again against those parts.
async function showViews(
	gate: Gate,
	current: Round,
	raw: JsonValue | undefined,
	passed: Card[],
	signal: AbortSignal,
): Promise<string[]> {
	const lines: string[] = []
	const top = (cards: Card[]) => cards.findLast((card) => card.kind === 'layout' && card.layout.within.length === 0)
	const named = top(passed.filter(Boolean))
	if (raw === undefined && !(named && current.views)) return lines
	const shown = named ?? top(cardsShown(current))
	const stored = (await gate.store.read()).current.findLast(
		(entry) => entry.kind === 'layout' && entry.within.length === 0,
	)
	const names =
		shown?.kind === 'layout'
			? shown.layout.parts.map((part) => part.name)
			: stored?.kind === 'layout'
				? stored.parts.map((part) => part.name)
				: []
	if (named && current.views) {
		const again = await checkViews(gate.sources.repo, viewsDraft(current.views), { parts: names }, signal)
		current.views = again.views
		for (const { where, problems } of again.sentBack) {
			lines.push(
				`${where} no longer fits the parts and was dropped. Send it again if it should stay.`,
				...problems.map((p) => `- ${p}`),
			)
		}
	}
	if (raw === undefined) return lines
	const checked = await checkViews(
		gate.sources.repo,
		readViews(objectOf(raw)),
		{
			parts: names,
			held: current.views ?? { world: null, runtime: null },
		},
		signal,
	)
	const before = new Set(itemIds(current.views))
	current.views = checked.views
	const taken = itemIds(checked.views).filter((id) => !before.has(id))
	if (taken.length > 0) lines.push(`Drawings: ken took ${taken.join(', ')}.`)
	for (const { where, problems, waits } of checked.sentBack) {
		if (!waits) current.sentBack += 1
		current.emit({ kind: 'step', step: { kind: 'sent-back', what: where, problems } })
		lines.push(`${where} sent back. The reader saw nothing of it.`, ...problems.map((p) => `- ${p}`))
	}
	// One item that fails takes with it every item that names it. Together those cost one, or a single bad quote
	// would spend all the reply may send back.
	if (checked.sentBack.some((each) => each.waits)) {
		current.sentBack += 1
		lines.push('An item that only names one ken did not take is fine as it is. Send it again with the item it names.')
	}
	return lines
}

function itemIds(views: Views | null): string[] {
	const { world, runtime } = views ?? { world: null, runtime: null }
	return [
		...(world?.outside ?? []),
		...(world?.crossings ?? []),
		...(runtime?.frames ?? []),
		...(runtime?.things ?? []),
		...(runtime?.crossings ?? []),
		...(runtime?.gaps ?? []),
	].map((item) => item.id)
}

// A card shows once in a reply. A thing to know or a term shows once in each brief, since two parts may share one.
function cardId(card: Card, brief: { number: number } | null): string {
	return createHash('sha256')
		.update(JSON.stringify(brief ? [card, brief.number] : card))
		.digest('hex')
}

// The term as this reply already showed it, or as the record holds it, with the record's note as its meaning. meaning
// is the model's, for a topic the record keeps no note on. null when the term is new.
async function heldTerm(store: RecordStore, shown: Card[], name: string, meaning: string): Promise<Card | null> {
	const before = shown.find((card) => card.kind === 'topic' && sameName(card.topic.name, name))
	if (before) return before
	const { current } = await store.read()
	const topic = current.find((entry) => entry.kind === 'topic' && sameName(entry.name, name))
	if (topic?.kind !== 'topic') return null
	const note = current.findLast((entry) => entry.kind === 'note' && entry.topic === topic.id)
	const kept = note?.kind === 'note' ? note.text : meaning
	return { kind: 'topic', topic: { name: topic.name, note: kept, quotes: topic.quotes, replaces: null } }
}

// The things to know and the terms of a brief, as the cards ken checks them as.
function briefDrafts(brief: BriefDraft): ReturnType<typeof draftsOf> {
	return [
		...brief.points.map(({ where, parse }) => ({
			kind: 'claim' as const,
			where,
			parse: (problems: string[]) => ({ kind: 'claim' as const, draft: parse(problems) }),
		})),
		...brief.terms.map(({ where, parse }) => ({
			kind: 'topic' as const,
			where,
			term: true,
			parse: (problems: string[]) => ({ kind: 'topic' as const, draft: parse(problems) }),
		})),
	]
}

function nothingShown(problems: string[]): string {
	return ['Nothing shown, and nothing counted against you.', ...problems.map((problem) => `- ${problem}`)].join('\n')
}

// The first scope of a reply fixes the change it is about. Another one is refused: one reply explains one change.
async function setScope(gate: Gate, current: Round, raw: JsonObject, signal: AbortSignal): Promise<string | null> {
	const scope = readArgs(raw, 'show scope')
	const resolved = await resolveRange(gate.sources.repo, { base: scope.text('base'), head: scope.text('head') }, signal)
	if (resolved.kind !== 'ok') return `Scope: ${scopeProblem(resolved)}`
	const { range } = resolved
	if (current.scope) {
		const same = current.scope.range.base === range.base && current.scope.range.head === range.head
		const now = `${short(current.scope.range.base)}..${short(current.scope.range.head)}`
		return same ? null : `This reply is about ${now}. One reply explains one change: leave out scope.`
	}
	current.scope = { range, work: null, hunks: null }
	current.emit(await changeNamed(gate.sources.repo, range, signal))
	// A risk shown in the same turn, before the scope came, is about the change too.
	if (current.asked && current.step === 'talk') {
		const risks = current.pending.flatMap((item) =>
			item.kind === 'card' && item.card.kind === 'risk' ? [item.card.risk] : [],
		)
		current.pending = current.pending.filter((item) => item.kind !== 'card' || item.card.kind !== 'risk')
		current.held.push(...risks)
	}
	return null
}

// The page draws the change over the project's parts at the top of the reply as soon as it knows the range.
export async function changeNamed(repo: Repository, range: Range, signal?: AbortSignal): Promise<ChatEvent> {
	const log = await repo.log(range, signal)
	return { kind: 'change', base: range.base, head: range.head, commits: log.kind === 'ok' ? log.commits : [] }
}

export function contextOf(gate: Gate, current: Round): CardContext {
	const { scope } = current
	if (!scope) return { sources: gate.sources, change: null }
	const hunks = () => {
		scope.hunks ??= changedHunks(gate.sources.repo, scope.range, new AbortController().signal)
		return scope.hunks
	}
	return { sources: gate.sources, change: { range: scope.range, hunks } }
}

// A part inside a part, named as that part, reads as the same thing twice: "Engine" inside "Engine". The part around a
// level is the newest one the record names whose paths are the level's.
async function namedAsAround(store: RecordStore, draft: LayoutDraft, where: string): Promise<string[]> {
	const paths = (list: string[]) =>
		list
			.map((path) => path.replace(/\/+$/, ''))
			.toSorted()
			.join('\n')
	const within = paths(draft.within)
	if (within === '') return []
	const around = (await store.read()).current
		.flatMap((entry) => (entry.kind === 'layout' ? entry.parts : []))
		.findLast((part) => paths(part.places.map((place) => place.path)) === within)
	if (!around) return []
	return draft.parts.flatMap((part, at) =>
		sameName(part.name, around.name)
			? [
					`${where}: part ${at + 1} ("${part.name.trim()}") has the name of the part it sits in. Name what it does inside ${around.name}.`,
				]
			: [],
	)
}

async function topicNames(store: RecordStore): Promise<string[]> {
	return (await store.read()).current.flatMap((entry) => (entry.kind === 'topic' ? [entry.name] : []))
}

function cardsShown(current: Round): Card[] {
	return [...current.items, ...current.pending].flatMap((item) => (item.kind === 'card' ? [item.card] : []))
}

type ReadQuote = (raw: JsonObject) => Quote

// Each card the call sends, in the order the reader gets them, with the name the result uses for it. A card parses
// into its draft with the quote problems it has, which send it back before ken checks a quote.
// head is the last commit of the change the reply is about, when it is about one. A quote that names no commit and no
// session is then read there: a note on a change quotes that change, and sending its card back for the commit cost a
// turn.
function draftsOf(
	raw: JsonObject,
	head?: string,
): { kind: CardDraft['kind']; where: string; term?: boolean; parse: (problems: string[]) => CardDraft }[] {
	const given = (value: JsonValue | undefined) => value !== undefined && value !== ''
	const atHead = (quote: JsonObject): JsonObject =>
		head === undefined || given(quote.commit) || given(quote.session) ? quote : { ...quote, commit: head }
	const each = (
		list: string,
		name: string,
		kind: CardDraft['kind'],
		toDraft: (one: JsonObject, quote: ReadQuote) => CardDraft,
	) =>
		optionalList(raw[list]).map((one, at) => ({
			kind,
			where: `${name} ${at + 1}`,
			parse: (problems: string[]) => toDraft(one, (quote) => quoteOf(atHead(quote), problems)),
		}))
	return [
		...each('diagrams', 'Diagram', 'diagram', (one, quote) => ({ kind: 'diagram', draft: diagramDraftOf(one, quote) })),
		...each('claims', 'Claim', 'claim', (one, quote) => ({ kind: 'claim', draft: claimOf(one, 'show claim', quote) })),
		...each('decisions', 'Decision', 'decision', (one, quote) => ({ kind: 'decision', draft: decisionOf(one, quote) })),
		...each('risks', 'Risk', 'risk', (one, quote) => ({ kind: 'risk', draft: claimOf(one, 'show risk', quote) })),
		...each('topics', 'Topic', 'topic', (one, quote) => ({ kind: 'topic', draft: topicOf(one, quote) })),
		...(raw.layout === undefined
			? []
			: [
					{
						kind: 'layout' as const,
						where: 'The layout',
						parse: (problems: string[]) => ({
							kind: 'layout' as const,
							draft: layoutOf(objectOf(raw.layout), (quote) => quoteOf(quote, problems), problems),
						}),
					},
				]),
	]
}

function layoutOf(raw: JsonObject, quoteOf: ReadQuote, problems: string[]): LayoutDraft {
	const layout = readArgs(raw, 'show layout')
	const texts = (value: JsonValue | undefined) => (isList(value) ? value.map(String) : [])
	return {
		within: texts(raw.within),
		at: layout.optionalText('at'),
		parts: listOf(raw.parts).map((each) => {
			const part = readArgs(each, 'show part')
			return { name: part.name('name'), job: part.text('job'), paths: texts(each.paths) }
		}),
		arrows: optionalList(raw.arrows).map((each) => {
			const arrow = readArgs(each, 'show arrow')
			// A layout names its commit once, so an arrow's quote that gives none is read at it.
			const at = layout.optionalText('at') ?? 'HEAD'
			const quotes = listOf(each.quotes).flatMap((one) => {
				const quote = quoteOf('commit' in one || 'session' in one ? one : { ...one, commit: at })
				if (!('session' in quote)) return [quote]
				problems.push('An arrow between parts quotes a file of the project, never a saved session.')
				return []
			})
			return { from: arrow.name('from'), to: arrow.name('to'), text: arrow.text('text'), quotes }
		}),
		about: layout.optionalText('about'),
		flows: texts(raw.flows),
	}
}

function stepOf(raw: JsonObject): { number: number; text: string } {
	const step = readArgs(raw, 'show step')
	const number = step.optionalLine('number')
	if (number === undefined) throw new Error('show: a step has no number, so its schema and its reader disagree')
	return { number, text: step.text('text') }
}

function topicOf(raw: JsonObject, quoteOf: ReadQuote) {
	const topic = readArgs(raw, 'show topic')
	return {
		name: topic.name('name'),
		quotes: listOf(raw.quotes).map(quoteOf),
		note: topic.text('note'),
		replaces: topic.optionalText('replaces') ?? null,
	}
}

function decisionOf(raw: JsonObject, quoteOf: ReadQuote) {
	const decision = readArgs(raw, 'show decision')
	const undo = UNDO.find((known) => known === decision.text('undo'))
	if (!undo) throw new Error('show: undo is not in UNDO, so its schema and its reader disagree')
	return {
		question: decision.text('question'),
		chosen: decision.text('chosen'),
		reason: { text: decision.text('reason'), quotes: listOf(raw.reason_quotes).map(quoteOf) },
		rejected: listOf(raw.rejected).map((rawRejected) => {
			const rejected = readArgs(rawRejected, 'show rejected option')
			return { option: rejected.text('option'), reason: rejected.text('reason') }
		}),
		undo,
		needsOwner: decision.flag('needs_owner'),
		quotes: listOf(raw.quotes).map(quoteOf),
		...namedTopic(decision.optionalText('topic')),
		...absentOf(raw.absent),
	}
}

function absentOf(raw: JsonValue | undefined): { absent?: { text: string; under: string | null } } {
	if (raw === undefined) return {}
	const absent = readArgs(objectOf(raw), 'show absent')
	return { absent: { text: absent.text('text'), under: absent.optionalText('under') ?? null } }
}

function namedTopic(topic: string | undefined): { topic?: string } {
	return topic === undefined ? {} : { topic }
}

export function claimOf(raw: JsonObject, what: string, quoteOf: ReadQuote) {
	const claim = readArgs(raw, what)
	const weight = WEIGHTS.find((known) => known === claim.optionalText('weight'))
	return {
		text: claim.text('text'),
		label: claim.text('label'),
		quotes: listOf(raw.quotes).map(quoteOf),
		...namedTopic(claim.optionalText('topic')),
		...(weight === undefined ? {} : { weight }),
		...absentOf(raw.absent),
	}
}

function diagramDraftOf(raw: JsonObject, quoteOf: ReadQuote): DiagramDraft {
	const diagram = readArgs(raw, 'show diagram')
	const kind = DIAGRAM_KINDS.find((known) => known === diagram.text('kind'))
	if (!kind) throw new Error('show: a diagram kind is not in DIAGRAM_KINDS, so its schema and its reader disagree')
	const node = (each: JsonObject) => ({
		name: readArgs(each, 'show diagram node').text('name'),
		quotes: optionalList(each.quotes).map(quoteOf),
	})
	const edge = (each: JsonObject) => {
		const read = readArgs(each, 'show diagram edge')
		return {
			from: read.text('from'),
			to: read.text('to'),
			text: read.text('text'),
			label: read.optionalText('label'),
			quotes: optionalList(each.quotes).map(quoteOf),
		}
	}
	return {
		kind,
		title: diagram.text('title'),
		label: diagram.text('label'),
		boxes: optionalList(raw.boxes).map((each) => ({
			...node(each),
			group: readArgs(each, 'show box').optionalText('group'),
		})),
		arrows: optionalList(raw.arrows).map(edge),
		participants: optionalList(raw.participants).map(node),
		messages: optionalList(raw.messages).map(edge),
		entities: optionalList(raw.entities).map((each) => ({
			...node(each),
			fields: optionalList(each.fields).map((rawField) => {
				const field = readArgs(rawField, 'show field')
				return { name: field.text('name'), type: field.text('type') }
			}),
		})),
		relations: optionalList(raw.relations).map((each) => {
			const cardinality = CARDINALITIES.find((known) => known === readArgs(each, 'show relation').text('cardinality'))
			if (!cardinality)
				throw new Error('show: a cardinality is not in CARDINALITIES, so its schema and reader disagree')
			return { ...edge(each), cardinality }
		}),
	}
}

// A quote names one source: a session, or a commit with a path for a file and none for the commit's message. A quote
// that names both, or neither, adds a problem, and the card goes back before ken checks any quote.
export function quoteOf(raw: JsonObject, problems: string[]): Quote {
	const quote = readArgs(raw, 'show quote')
	const text = quote.text('text')
	const session = quote.optionalText('session')
	const commit = quote.optionalText('commit')
	const first = JSON.stringify(text.trim().split('\n')[0]?.slice(0, 60) ?? '')
	if (session !== undefined) {
		if (commit !== undefined || quote.optionalText('path') !== undefined) {
			problems.push(
				`The quote ${first} names a session and a commit. A quote has one source: leave out path and commit to quote a session.`,
			)
		}
		return { session, text }
	}
	if (commit === undefined) {
		problems.push(
			`The quote ${first} names no source. Give commit, and path for a file, or give session to quote a saved session.`,
		)
	}
	const line = quote.optionalLine('line')
	return {
		path: quote.optionalText('path') ?? null,
		commit: commit ?? '',
		text,
		...(line === undefined ? {} : { line }),
	}
}

export function optionalList(value: JsonValue | undefined): JsonObject[] {
	return value === undefined ? [] : listOf(value)
}

function listOf(value: JsonValue | undefined): JsonObject[] {
	if (!isList(value)) throw new Error('show: a list argument is not a list, so its schema and reader disagree')
	return value.map(objectOf)
}

function objectOf(value: JsonValue | undefined): JsonObject {
	if (typeof value !== 'object' || value === null || isList(value)) {
		throw new Error('show: an object argument is not an object, so its schema and reader disagree')
	}
	return value
}

// Array.isArray does not narrow a readonly array out of a union, so it gets this guard.
function isList(value: JsonValue | undefined): value is readonly JsonValue[] {
	return Array.isArray(value)
}

// Every request sends the whole tool list again, and this schema is most of it. The quote, claim and edge shapes
// repeat, so each keeps its descriptions where the model first reads it and drops them in the copies after.
export function withoutDescriptions<T>(schema: T): T {
	return JSON.parse(JSON.stringify(schema, (key, value) => (key === 'description' ? undefined : value)))
}

const QUOTE_SCHEMA = {
	type: 'object',
	properties: {
		path: {
			type: 'string',
			description: "The path from the repository root. Leave it out to quote the commit's message instead.",
		},
		commit: {
			type: 'string',
			description:
				'The commit you read the lines at, or whose message you quote. Left out in a reply about a change, it is the last commit of that change, so a removed line needs the base commit here.',
		},
		session: {
			type: 'string',
			description: 'To quote a saved session instead: its id from list_sessions. Then leave out path and commit.',
		},
		text: {
			type: 'string',
			description:
				'The exact whole lines, copied from read_file, diff, log or read_session output, without line numbers or + and - signs',
		},
		line: { type: 'integer', minimum: 1, description: 'The number of the first quoted line of a file' },
	},
	required: ['text'],
	additionalProperties: false,
} as const
export const QUOTE = withoutDescriptions(QUOTE_SCHEMA)

const ABSENT_SCHEMA = {
	type: 'object',
	description:
		'Only for an entry that says something is missing, never called or not tested: the text that would be there if it were not. ken searches the head commit for it and rejects the answer if it is there.',
	properties: {
		text: {
			type: 'string',
			description: 'A name or a short phrase on one line, 3 to 80 characters, such as the function a test would call',
		},
		under: { type: 'string', description: 'Search only the paths that start with this, such as "test/"' },
	},
	required: ['text'],
	additionalProperties: false,
} as const

const TOPIC_NAME = {
	type: 'string',
	description: "The topic it belongs to, if any: a topic name from the record's index, or one you send in topics",
} as const

export const CLAIM_SCHEMA = {
	type: 'object',
	properties: {
		text: { type: 'string', description: 'One idea in one or two short sentences, in plain words' },
		label: {
			type: 'string',
			description:
				'"inferred" for what you worked out from the code or the diff, every reason why included. "found-by-search" for a relation between pieces of code, such as "this calls that", that you found by searching and did not prove. "from-the-session" for what you read in a saved session and quote from it.',
		},
		quotes: { type: 'array', minItems: 1, items: QUOTE_SCHEMA },
		topic: TOPIC_NAME,
		absent: ABSENT_SCHEMA,
	},
	required: ['text', 'label', 'quotes'],
	additionalProperties: false,
} as const

// The model weighs each risk. The page shows the serious ones first and folds the minor ones, so the words say what
// "hurt" means: a judge found that a model told only "hurt in normal use" weighed every risk of a change minor.
export const WEIGHT_RULE =
	'"serious" when someone who uses the thing in the normal way is hurt by it: they lose work, get a wrong result or a failure, or find refused what worked before. "minor" when it needs a rare case or costs little'

const CLAIM = withoutDescriptions(CLAIM_SCHEMA)
export const RISK_SCHEMA = {
	...CLAIM,
	properties: {
		...CLAIM.properties,
		weight: {
			type: 'string',
			enum: WEIGHTS,
			description: WEIGHT_RULE,
		},
	},
	required: [...CLAIM.required, 'weight'],
} as const

export const DECISION_SCHEMA = {
	type: 'object',
	properties: {
		question: {
			type: 'string',
			description: 'The question the decision answers, such as "How long does a retry wait?"',
		},
		chosen: { type: 'string', description: 'The option the code took' },
		reason: { type: 'string', description: 'Why this option was chosen, in one or two short sentences' },
		reason_quotes: {
			type: 'array',
			description:
				'Only lines that say why the option was chosen: lines of a commit message, a comment, a doc or a saved session that state the reason, not lines that say what was done. An empty list when nothing you read says why. ken labels a decision whose reason quotes the body of a commit message "recorded", one whose reason quotes a session "from-the-session", and any other "inferred".',
			items: QUOTE,
		},
		rejected: {
			type: 'array',
			description:
				'Options the code or the history shows were tried or weighed: a reverted commit, a comment, a commit message. Leave it empty when there is no such sign. Never invent one.',
			items: {
				type: 'object',
				properties: {
					option: { type: 'string' },
					reason: { type: 'string', description: 'Why it was not chosen, as the code or the history shows it' },
				},
				required: ['option', 'reason'],
				additionalProperties: false,
			},
		},
		undo: { type: 'string', enum: UNDO, description: 'How much work it would take to choose differently later' },
		needs_owner: {
			type: 'boolean',
			description:
				'true when the owner should look at it: a choice a commit message leaves to the owner, a guess about intent, a risk, or a choice with a cost',
		},
		quotes: { type: 'array', minItems: 1, description: 'The lines that show what was chosen', items: QUOTE },
		topic: TOPIC_NAME,
		absent: ABSENT_SCHEMA,
	},
	required: ['question', 'chosen', 'reason', 'reason_quotes', 'rejected', 'undo', 'needs_owner', 'quotes'],
	additionalProperties: false,
} as const

const TOPIC_SCHEMA = {
	type: 'object',
	properties: {
		name: { type: 'string', description: 'A short name for a part of the project, such as "retry logic"' },
		quotes: { type: 'array', minItems: 1, items: QUOTE },
		note: { type: 'string', description: 'A few sentences on how this part works, for the next question about it' },
		replaces: { type: 'string', description: 'The id of a topic in the record that this one updates' },
	},
	required: ['name', 'quotes', 'note'],
	additionalProperties: false,
} as const

const NAME = { type: 'string', description: 'A short name, unique in the diagram' } as const
const DEFINED_AT = {
	type: 'array',
	description: 'Optional: the lines where it is defined, such as its header or its declaration',
	items: QUOTE,
} as const
const EDGE_PROPERTIES = {
	from: { type: 'string', description: 'The name of the box, participant or entity it starts at' },
	to: { type: 'string', description: 'The name of the one it ends at' },
	text: {
		type: 'string',
		description:
			'A few words: a verb such as "calls", "reads" or "writes to" for an arrow, what is sent for a message, how the two relate for a relation',
	},
	label: {
		type: 'string',
		description:
			'Leave it out to use the diagram label. "found-by-search" when you found this by searching and did not prove it.',
	},
	quotes: {
		type: 'array',
		description: 'At least one: the lines that show the call, the message or the link',
		items: QUOTE,
	},
} as const
const EDGE_SCHEMA = {
	type: 'object',
	properties: EDGE_PROPERTIES,
	required: ['from', 'to', 'text', 'quotes'],
	additionalProperties: false,
} as const

const DIAGRAM_SCHEMA = {
	type: 'object',
	properties: {
		kind: {
			type: 'string',
			enum: DIAGRAM_KINDS,
			description:
				'"component": how parts fit together, with boxes and arrows. "sequence": what happens in order, with participants and messages. "entity-relationship": what data there is and how it relates, with entities and relations.',
		},
		title: { type: 'string', description: 'What the diagram shows, in a few words' },
		label: { type: 'string', description: 'The label for the diagram as a whole, chosen as for a claim' },
		boxes: {
			type: 'array',
			description: `A component diagram's parts, at most ${DIAGRAM_BOUNDS.nodes}`,
			items: {
				type: 'object',
				properties: {
					name: NAME,
					group: { type: 'string', description: 'Optional: a name several boxes share, such as a layer' },
					quotes: DEFINED_AT,
				},
				required: ['name'],
				additionalProperties: false,
			},
		},
		arrows: {
			type: 'array',
			description: `A component diagram's arrows, at most ${DIAGRAM_BOUNDS.edges}`,
			items: EDGE_SCHEMA,
		},
		participants: {
			type: 'array',
			description: `A sequence diagram's participants, left to right, at most ${DIAGRAM_BOUNDS.nodes}`,
			items: {
				type: 'object',
				properties: { name: NAME, quotes: DEFINED_AT },
				required: ['name'],
				additionalProperties: false,
			},
		},
		messages: {
			type: 'array',
			description: `A sequence diagram's messages, in the order they happen, at most ${DIAGRAM_BOUNDS.edges}`,
			items: withoutDescriptions(EDGE_SCHEMA),
		},
		entities: {
			type: 'array',
			description: `An entity-relationship diagram's entities, at most ${DIAGRAM_BOUNDS.nodes}`,
			items: {
				type: 'object',
				properties: {
					name: NAME,
					fields: {
						type: 'array',
						description: `The fields that matter, at most ${DIAGRAM_BOUNDS.fields}`,
						items: {
							type: 'object',
							properties: { name: { type: 'string' }, type: { type: 'string' } },
							required: ['name', 'type'],
							additionalProperties: false,
						},
					},
					quotes: DEFINED_AT,
				},
				required: ['name'],
				additionalProperties: false,
			},
		},
		relations: {
			type: 'array',
			description: `An entity-relationship diagram's relations, at most ${DIAGRAM_BOUNDS.edges}`,
			items: {
				type: 'object',
				properties: {
					...withoutDescriptions(EDGE_PROPERTIES),
					cardinality: {
						type: 'string',
						enum: CARDINALITIES,
						description: 'How many of the first entity relate to how many of the second',
					},
				},
				required: ['from', 'to', 'text', 'cardinality', 'quotes'],
				additionalProperties: false,
			},
		},
	},
	required: ['kind', 'title', 'label'],
	additionalProperties: false,
} as const

const LAYOUT_SCHEMA = {
	type: 'object',
	description:
		"Give it when the reader asks for the main parts of the project or of one folder. One level of the project's layout: the parts the reader would name, what each does, and which part uses which. ken checks every path and arrow, keeps the level, and shows it as the picture of the project.",
	properties: {
		within: {
			type: 'array',
			description: 'The paths this level shows the inside of, as ken gave them. An empty list for the whole project.',
			items: { type: 'string' },
		},
		at: { type: 'string', description: 'The commit you read. HEAD when left out.' },
		about: {
			type: 'string',
			description: `What this level is, who uses it, and the one idea its maintainer would say first, in one or two plain sentences, at most ${LAYOUT_BOUNDS.about} characters. ken sends back a layout without it.`,
		},
		flows: {
			type: 'array',
			description: `Up to ${LAYOUT_BOUNDS.flows} processes of this level that a diagram would show better than the parts do, each as a short request the reader can press, such as "How an order is paid", at most ${LAYOUT_BOUNDS.flow} characters. Name only what the code you read does, and leave it out when there is none.`,
			items: { type: 'string' },
		},
		parts: {
			type: 'array',
			description: `${LAYOUT_BOUNDS.fewest} to ${LAYOUT_BOUNDS.parts} parts. No two share a file.`,
			items: {
				type: 'object',
				properties: {
					name: {
						type: 'string',
						description: `What the reader would call it, such as "Chat engine", at most ${LAYOUT_BOUNDS.name} characters`,
					},
					job: {
						type: 'string',
						description: `One sentence with a verb on what it does for whoever uses it, about 80 characters and never more than ${LAYOUT_BOUNDS.job}. No file names, flags or build steps.`,
					},
					paths: {
						type: 'array',
						description: 'The folders and files it holds, each inside within',
						items: { type: 'string' },
					},
				},
				required: ['name', 'job', 'paths'],
				additionalProperties: false,
			},
		},
		arrows: {
			type: 'array',
			description: `At most ${LAYOUT_BOUNDS.arrows}: which part uses which, by the relation that matters when the code runs (calls, launches as its own process, reads the files of) before an import of types. Each rests on lines of code from a file of the part it starts at. One quote names a folder or file of the part it ends at, as an import line does, and a second may be the line that calls a name that import brings in. A comment does not count. Leave out an arrow you cannot quote that way.`,
			items: {
				type: 'object',
				properties: {
					from: { type: 'string', description: 'The name of the part that uses the other' },
					to: { type: 'string', description: 'The name of the part it uses' },
					text: {
						type: 'string',
						description:
							'A verb of one to four words said from the part the arrow starts at, so "from, verb, to" reads as a sentence: "calls", "reads" or "runs questions in". Never a passive verb such as "is used by". It says only what the quoted lines show',
					},
					quotes: {
						type: 'array',
						description:
							"Each with path and text. A quote with no commit is read at the layout's at. The import that names the other part, and the call the verb is about.",
						items: QUOTE,
					},
				},
				required: ['from', 'to', 'text', 'quotes'],
				additionalProperties: false,
			},
		},
	},
	required: ['within', 'parts'],
	additionalProperties: false,
} as const

const SHOW_SCHEMA = {
	type: 'object',
	properties: {
		scope: {
			type: 'object',
			description:
				'Give it when the reply is about a change: the base and head commits of that change. A merge commit runs from <merge>^1 to the merge.',
			properties: { base: { type: 'string' }, head: { type: 'string' } },
			required: ['base', 'head'],
			additionalProperties: false,
		},
		work: {
			type: 'object',
			description:
				'Give it with scope when the reply explains a piece of work, such as a task, a branch or a pull request. ken stores the reply in the record under this title.',
			properties: { title: { type: 'string', description: 'A short name for the piece of work' } },
			required: ['title'],
			additionalProperties: false,
		},
		step: {
			type: 'object',
			description:
				'Only when the reader asks you to walk them through a change: one step, with the claims in this call as its proof. Send one show call per step, numbered from 1, in the order a reviewer should read the change. ken links each step to the parts and the changed lines its quotes fall in, so quote the changed lines. To fix a card of a step that came back, send it again with the same step.',
			properties: {
				number: { type: 'integer', minimum: 1 },
				text: {
					type: 'string',
					description: `In your own words: at most two short sentences, ${STEP_WORDS} words in all. The detail goes in the claims.`,
				},
			},
			required: ['number', 'text'],
			additionalProperties: false,
		},
		claims: { type: 'array', description: 'Claims about the code that need proof, one idea each', items: CLAIM_SCHEMA },
		decisions: { type: 'array', description: 'Decisions a change made', items: DECISION_SCHEMA },
		risks: {
			type: 'array',
			description: 'What could go wrong, or what the owner should watch, each with the lines it starts from',
			items: RISK_SCHEMA,
		},
		diagrams: {
			type: 'array',
			description: 'Basic diagrams that show how parts fit together or what happens in order. ken draws them.',
			items: DIAGRAM_SCHEMA,
		},
		topics: { type: 'array', description: 'Parts of the project the reply explains', items: TOPIC_SCHEMA },
		layout: LAYOUT_SCHEMA,
		brief: briefSchema(QUOTE),
		views: viewsSchema(QUOTE),
	},
	additionalProperties: false,
} as const

function offered(fields: readonly ShowField[]) {
	const properties = Object.fromEntries(fields.map((field) => [field, SHOW_SCHEMA.properties[field]]))
	return { type: 'object', properties } as const
}

// A free question can ask for any card. Keep the large drawing and brief forms within reach without sending them
// on every read. The tool still checks its arguments against SHOW_SCHEMA, including forms the model already knows.
const FORMATS = [
	['diagrams', 'Component, sequence and data diagrams'],
	['layout', 'Named parts and the paths and arrows that connect them'],
	['brief', 'One part or answer with points, terms and questions'],
	['views', 'Outside systems, runtime containers, stores and calls'],
] as const

const FOCUSED_FORMATS = [
	...FORMATS,
	['decisions', 'A choice for the reader, with alternatives and evidence'],
	['risks', 'A risk, its effect and the lines that show it'],
	['step', 'One step of a walkthrough'],
] as const

export function showFormats(focused: boolean) {
	const formats = focused ? FOCUSED_FORMATS : FORMATS
	const skills: Skill[] = formats.map(([name, description]) => ({
		name,
		description,
		load: () => JSON.stringify(SHOW_SCHEMA.properties[name]),
	}))
	const properties = Object.fromEntries(
		formats.map(([name, description]) => {
			const shape = SHOW_SCHEMA.properties[name]
			return [
				name,
				{
					type: shape.type,
					...(shape.type === 'array' ? { items: { type: 'object' } } : {}),
					description: `${description}. Load ken__${name} with core__load_skill for its fields.`,
				},
			]
		}),
	)
	return { skills, schema: { ...SHOW_SCHEMA, properties: { ...SHOW_SCHEMA.properties, ...properties } } }
}
