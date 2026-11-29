// The questions slice 6 writes for the agent, each a line the reader asks and ken's list under it, as the lenses of
// slice 4 do: the list speaks to the reader, and LIST_SAID tells the model who "you" is. The page and the terminal
// show the list before the agent explains it. empty says the list holds nothing to explain, so ken does not ask the
// agent at all.
import { LIST_SAID, linesText, type TopicState } from '../map/index.ts'
import type { RecordRead, Who } from '../record/index.ts'
import type { Range, Repository } from '../repo/index.ts'
import type { ChangeCommit, OpenItems, OpenTopic } from './open-items.ts'
import { type Author, authorsOf, findAuthor, type PersonChanges, personChanges } from './person.ts'
import { type Since, sinceOf, type TimeRange, timeRange } from './time-range.ts'
import { at, onDay } from './when.ts'

export type LensQuestion = { text: string; empty: boolean }

// What a lens reads besides git: the record, the reader's map now, and the reader's last question, if any.
export type LensFacts = {
	record: RecordRead
	states: TopicState[]
	lastQuestion: { askedAt: string; head: string | null } | undefined
}

type Written = { kind: 'ok'; question: LensQuestion } | { kind: 'refused'; problem: string }

// since is what the reader typed or picked: "14d", "2026-11-01" or "question".
export async function personLens(
	repo: Repository,
	facts: LensFacts,
	asked: { author: string; since: string },
	now: Date,
	signal?: AbortSignal,
): Promise<Written> {
	const since = sinceOf(asked.since, facts.lastQuestion)
	if (since.kind !== 'ok') return since
	const range = await timeRange(repo, since.since, now, signal)
	if (range.kind !== 'ok') return range
	const userEmail = await repo.userEmail(signal)
	const author = findAuthor(authorsOf(range.range.commits, userEmail), asked.author)
	if (author.kind !== 'ok') return author
	const changes = personChanges(range.range, author.author, { ...facts, userEmail })
	return { kind: 'ok', question: personQuestion(changes) }
}

export async function rangeLens(
	repo: Repository,
	facts: LensFacts,
	asked: string,
	now: Date,
	signal?: AbortSignal,
): Promise<Written> {
	const since = sinceOf(asked, facts.lastQuestion)
	if (since.kind !== 'ok') return since
	const range = await timeRange(repo, since.since, now, signal)
	if (range.kind !== 'ok') return range
	return { kind: 'ok', question: rangeQuestion(range.range, facts.record, await repo.userEmail(signal)) }
}

const MAX_LISTED = 20
const MAX_AUTHORS = 10

const WHO: Record<Who, string> = {
	owner: 'you',
	'owner-agent': 'your coding agent',
	collaborator: 'a collaborator',
	unknown: 'git cannot tell who',
}

export function openQuestion(open: OpenItems): LensQuestion {
	const decisions = open.decisions.map(
		(d) =>
			`- A decision needs your call: ${d.question} What was chosen: "${d.chosen}" It is decision ${d.id} in the record.`,
	)
	const topics = open.topics.map(
		({ state, commits }) =>
			`- ${state.topic} changed since you understood it ${onDay(state.entry.date)}: ${state.changed.map(linesText).join(', ')}. ${commitsSaid(commits)}`,
	)
	const list = [...decisions, ...topics]
	if (list.length === 0) {
		const none = '- Nothing is open: no decision waits on you, and no topic you understood has changed since.'
		return { text: ['What is open for me in this project?', LIST_SAID, none].join('\n'), empty: true }
	}
	return { text: ['What is open for me in this project?', LIST_SAID, ...list].join('\n'), empty: false }
}

// "Explain what changed" on one topic of the open list.
export function topicQuestion({ state, commits }: OpenTopic): LensQuestion {
	return {
		text: [
			`What changed in ${state.topic} since I understood it ${onDay(state.entry.date)}?`,
			LIST_SAID,
			`- Its code changed since: ${state.changed.map(linesText).join(', ')}.`,
			...(commits.length === 0 ? ['- ken found no commit to its files since then.'] : commits.map(commitLine)),
		].join('\n'),
		empty: false,
	}
}

export function personQuestion({ author, range, commits, topics }: PersonChanges): LensQuestion {
	const when = sinceWords(range.since)
	const who = author.by.map((by) => WHO[by]).join(' or ')
	const made =
		commits.length === 0
			? [`- ${author.name} made no commit ${when}.`]
			: [
					`- ${author.name} <${author.email}> (${who}) made ${count(commits.length)} ${ends(range)}:`,
					...commits.slice(0, MAX_LISTED).map((c) => `- ${short(c.hash)} ${at(c.date)}: ${c.subject}`),
					...(commits.length > MAX_LISTED ? [`- and ${commits.length - MAX_LISTED} older ones`] : []),
					...fromFirst(range),
				]
	const known = topics.map(
		({ state, commits: touched }) =>
			`- You understood ${state.topic} ${onDay(state.entry.date)}. ${author.name}'s ${touched.map(short).join(', ')} touched its files, and ${state.kind === 'unchanged' || state.changed.length === 0 ? 'its quoted lines are as you knew them' : `its code changed since: ${state.changed.map(linesText).join(', ')}`}.`,
	)
	return {
		text: [
			`What did ${author.name} change in the topics I know, ${when}?`,
			LIST_SAID,
			...made,
			...(known.length > 0 ? known : commits.length > 0 ? ['- None of their commits touched a topic you know.'] : []),
		].join('\n'),
		empty: known.length === 0,
	}
}

// The lens "a time range". The agent reads the record's pieces of work first, as its prompt says.
export function rangeQuestion(range: TimeRange, record: RecordRead, userEmail: string | null): LensQuestion {
	const when = sinceWords(range.since)
	if (range.commits.length === 0) {
		return { text: [`What happened ${when}?`, LIST_SAID, `- No commit landed ${when}.`].join('\n'), empty: true }
	}
	const authors = authorsOf(range.commits, userEmail)
	const inRange = new Set<string>(range.commits.map((commit) => commit.hash))
	const work = record.current.flatMap((entry) =>
		entry.kind === 'work' && entry.commits.some((commit) => inRange.has(commit.hash)) ? [entry] : [],
	)
	return {
		text: [
			`What happened ${when}, ${ends(range)}?`,
			LIST_SAID,
			`- ${count(range.commits.length)}: ${authorsSaid(authors)}.`,
			...fromFirst(range),
			...(work.length === 0
				? ['- The record has no piece of work in this range yet.']
				: work
						.slice(-MAX_LISTED)
						.map(
							(each) =>
								`- Work the record has in this range: "${each.title}", ${short(each.range.base)}..${short(each.range.head)}`,
						)),
		].join('\n'),
		empty: false,
	}
}

// Who made the commits, the most commits first. One person can commit under two emails, so this counts by name.
function authorsSaid(authors: Author[]): string {
	const byName = new Map<string, number>()
	for (const author of authors) byName.set(author.name, (byName.get(author.name) ?? 0) + author.commits)
	const sorted = [...byName].sort(([, a], [, b]) => b - a)
	const shown = sorted.slice(0, MAX_AUTHORS).map(([name, commits]) => `${commits} by ${name}`)
	const more = sorted.length - shown.length
	return [...shown, ...(more > 0 ? [`and ${more} more ${more === 1 ? 'author' : 'authors'}`] : [])].join(', ')
}

// "Ask ken to name these parts" and "Name them again" on the picture of the project. The level as the reader sees it now is the
// starting point, and the rules are those show's layout is checked against, so the model can pass the check first time.
// name is what the reader calls the level, such as the part they opened, or null for the whole project.
export type PartsLevel = {
	name: string | null
	within: string[]
	head: string
	bounds: { fewest: number; parts: number; arrows: number; about: number; flows: number; flow: number }
	boxes: { name: string; paths: string[]; files: number; job: string | null; state: 'same' | 'changed' | 'gone' }[]
	named: { drawnAt: string; added: string[] } | null
	loose: string[]
	drawings?: ViewsAsk
	// Inside a part: what ken's model said of that part in its brief, each thing to know with the lines it quotes.
	parent?: { name: string; line: string; told: string[] }
}

// What the drawings of where a project runs start from: the deploy files plain code read, and the bounds show checks
// them against.
export type ViewsAsk = {
	deploy: {
		workloads: { file: string; name: string; kind: string; copies: number | null; said: number | null }[]
		dockerfiles: string[]
		unread: string[]
	}
	bounds: { outside: number; frames: number; things: number; crossings: number; gaps: number; quotes: number }
}

// The first lines ken writes for its runs on the parts: naming them, explaining them, and drawing a level, as
// partsQuestion, explainQuestion, viewsQuestion and viewQuestion below write them.
const PART_RUNS = [
	/^(Name|Name again) the main parts of /,
	/^Explain (the parts of .+|.+, a part of .+)$/,
	/^Draw where .+ runs and what it talks to$/,
	/^Show .+ another way: /,
]

// A saved question is a run on the parts, not an answer to a question, when its first line is one ken writes for one.
export function isPartsRun(question: string): boolean {
	const first = question.split('\n')[0] ?? ''
	return PART_RUNS.some((form) => form.test(first))
}

// At the top level, drawings is there, and the same run draws "In its world" and "Where it runs" with the parts.
export function partsQuestion(level: PartsLevel): LensQuestion {
	const { within, head, named, drawings } = level
	return {
		text: [
			`${named ? 'Name again' : 'Name'} the main parts of ${whereOf(level)}`,
			LIST_SAID,
			...levelLines(level),
			...(level.parent ? parentLines(level.parent) : []),
			...(drawings ? deployLines(drawings) : []),
			'',
			`Read the code at HEAD (${head}), then call show with layout, and within set to ${JSON.stringify(within)}.`,
			...layoutRules(level),
			...(drawings
				? [
						'Then draw two pictures of the whole project with those parts, as an architect would: "In its world" and "Where it runs". Send them with views, in the same show call as the layout or after it, never before: a thing names a part by the name the layout gives it.',
						...viewsRules(drawings),
					]
				: []),
			'Then say in two or three sentences how the parts fit together.',
		].join('\n'),
		empty: false,
	}
}

// "Ask ken to draw where this runs" on the top level, for a project whose parts were named before ken drew these.
export function viewsQuestion(level: PartsLevel & { drawings: ViewsAsk }): LensQuestion {
	return {
		text: [
			`Draw where ${whereOf(level)} runs and what it talks to`,
			LIST_SAID,
			...levelLines(level),
			...deployLines(level.drawings),
			'',
			`Read the code at HEAD (${level.head}), then call show with views: "In its world" and "Where it runs", as an architect would draw them. A thing names a part by its name above.`,
			...viewsRules(level.drawings),
			'Then say in one or two sentences where the project runs.',
		].join('\n'),
		empty: false,
	}
}

function deployLines({ deploy }: ViewsAsk): string[] {
	const workload = ({ file, name, kind, copies, said }: ViewsAsk['deploy']['workloads'][number]) =>
		`${kind} ${name} in ${file}, ${copies === null ? 'copies not given' : `${copies} ${copies === 1 ? 'copy' : 'copies'}`}${said ? ` (line ${said})` : ''}`
	return [
		...(deploy.workloads.length > 0
			? [`- ken read these from compose files and manifests: ${deploy.workloads.map(workload).join('; ')}.`]
			: ['- ken found no compose file and no manifest of a Deployment, StatefulSet or DaemonSet.']),
		...(deploy.dockerfiles.length > 0 ? [`- Dockerfiles: ${deploy.dockerfiles.join(', ')}.`] : []),
		...(deploy.unread.length > 0
			? [`- ken cannot read these, so read them yourself: ${deploy.unread.join(', ')}.`]
			: []),
	]
}

// What the two drawings hold, and the rules show checks them against, so the model can pass the check first time.
function viewsRules({ bounds }: ViewsAsk): string[] {
	return [
		'Give every item a short id of your own, such as "worker-thread". Items name each other by these ids, and one id names one item across both pictures.',
		`"In its world" (views.world): the project as one block, and around it at most ${bounds.outside} people and outside systems it deals with: who uses it, what it calls over a network or a process, what calls it, what it is a library inside, and code it loads at run time that it does not hold, such as plugins. A package the project imports runs inside the project, so it is neither an outside system nor a frame. For each, kind person or system, a name, one line on what it is, and the lines that show it: where the code reads a person's input, calls a host, imports a client library, or is imported. Then the crossings between the project and each: what crosses, how (http, https, grpc, sql, event, file, process, library, other), the direction said from the project (in, out or both), and the lines.`,
		`"Where it runs" (views.runtime): at most ${bounds.frames} frames, each a place code runs: a browser, a machine, a cluster, a process, a container, a worker thread, a virtual machine or sandbox, a function. Find every place the code starts code apart from itself: a new Worker, a spawn or a fork, a virtual machine or sandbox it creates, an entry point, a compose service, a manifest, a Dockerfile. Each is a frame, and its lines make it. A frame inside another names it with in, so a virtual machine made inside a worker thread sits in that thread. Code that runs inside the process with no thread of its own is no frame: its part sits in the process. Give copies only when a line gives the number, and quote that line.`,
		"Put each part in the frame it runs in, as a thing of kind part with the part's name, and quote the lines that show it runs there, such as where the frame's entry point imports it. A part that runs in two places is two things. A part that never runs when the product runs, such as repository tooling, sits in no frame.",
		'A store is a thing of kind store: a database, a cache, a queue, a bus, files or other, with a name, one line, and for a bus its topics. Quote where the code connects to it or reads and writes it. An outside system of "In its world" that the runtime calls is a thing of kind outside whose id is that system\'s id.',
		`At most ${bounds.crossings} crossings from one thing to another: a call that waits for its answer, with how it crosses, or an event picked up later, with its topic. Quote the lines on each side where the repository has them: the call or the send, and the handler or the read.`,
		`Where the repository does not say something a reader would ask, write a gap on that thing instead of guessing, such as "who runs it: not in the repository" or "no reader in the repository". At most ${bounds.gaps}.`,
		`Never guess. Each item rests on 1 to ${bounds.quotes} quoted lines of files. Leave out a frame, a thing or a crossing you cannot quote, or say it as a gap.`,
		'ken checks each item alone. One that comes back says why: fix it and send it again alone, in views. The items ken took stay.',
	]
}

// The box where the reader tells ken to show a level another way. asked is their own words. The level as they see it
// now and the layout rules follow, as in partsQuestion, and then what to do: draw the level again when the words are
// about the picture, draw one diagram when they ask for an order of events or the data, which parts cannot show, and
// keep a reader note when they are about the reader. diagram holds the bounds show checks a diagram against.
export function viewQuestion(
	level: PartsLevel & {
		arrows: { from: string; to: string; text: string }[]
		diagram: { nodes: number; edges: number; title: number }
	},
	asked: string,
): LensQuestion {
	const { within, head, arrows, diagram } = level
	const uses = arrows.map((arrow) => `${arrow.from} ${arrow.text} ${arrow.to}`)
	return {
		text: [
			`Show ${whereOf(level)} another way: ${asked}`,
			LIST_SAID,
			...levelLines(level),
			...(uses.length > 0 ? [`- The arrows now: ${uses.join('; ')}.`] : []),
			'',
			`If what I ask is about the picture, such as how the parts are grouped, how many there are or what the arrows show: read the code at HEAD (${head}), then call show with a layout that does it, with within set to ${JSON.stringify(within)}, and say in one or two sentences what changed.`,
			...layoutRules(level),
			'If it is about me, such as what I know or how I want things explained: call remember with one plain sentence, and draw the picture again only if it should change too.',
			`If what I ask needs an order of events or the shape of the data, such as following one request, a data flow or a lifecycle, read the code at HEAD (${head}) and call show with one diagram instead of a layout.`,
			'Use sequence for steps in order, component for calls between pieces, and entity-relationship for data.',
			'A diagram of a path through the code shows every actor that decides something on it, the ones outside the code too, such as a person, a model or a database.',
			`Give it a title of at most ${diagram.title} characters that says what it follows, at most ${diagram.nodes} participants, boxes or entities, and at most ${diagram.edges} messages, arrows or relations, each quoting the lines it rests on.`,
			'Write each message in plain words, such as "sends the prompt to the agent", never code such as "session.prompt(text)": the code it calls is in its quote.',
			'Then say in one or two sentences what it shows.',
			'If neither a layout nor a diagram can do what I ask, say so plainly, and say what I can ask for instead.',
		].join('\n'),
		empty: false,
	}
}

function parentLines(parent: NonNullable<PartsLevel['parent']>): string[] {
	return [
		`- ken's brief of ${parent.name} says: ${parent.line}`,
		...parent.told.map((line) => `  - ${line}`),
		'- Start from those lines: ask memory what else quotes a file before you read it.',
	]
}

function whereOf({ name, within }: PartsLevel): string {
	return name ?? (within.length === 0 ? 'this project' : within.join(', '))
}

function levelLines({ boxes, named, loose }: PartsLevel): string[] {
	const box = (each: PartsLevel['boxes'][number]) =>
		`${each.name} (${each.paths.join(', ')}, ${each.files === 1 ? '1 file' : `${each.files} files`})${each.job ? `: ${each.job}` : ''}`
	const changed = boxes.filter((each) => each.state !== 'same').map((each) => each.name)
	const moved = [
		...(changed.length > 0 ? [`${changed.join(', ')} changed since then`] : []),
		...(named && named.added.length > 0 ? [`${named.added.join(', ')} is new and in no part`] : []),
	]
	return [
		...(named
			? [
					`- ken's model named these parts at ${short(named.drawnAt)}: ${boxes.map(box).join('; ')}.`,
					...(moved.length > 0 ? [`- Since then: ${moved.join('; ')}.`] : []),
				]
			: [`- ken splits it by folder now: ${boxes.map(box).join('; ')}.`]),
		...(loose.length > 0 ? [`- In no part now: ${loose.join(', ')}.`] : []),
	]
}

// What a good picture of a level is, and the rules show's layout is checked against, so the model can pass the check
// first time. A reviewer found parts filed by folder, a product squeezed into one part and arrows that said more than
// their lines, so each rule says what to look at.
function layoutRules(level: PartsLevel): string[] {
	const { bounds } = level
	return [
		"Read the project's own maps before you group anything: the README, the design docs, a glossary, and any table in the code or the tests that names the modules or their boundaries. Call the parts what those call them, so the picture uses words the owner already knows.",
		`Group the paths into ${bounds.fewest} to ${bounds.parts} parts. Give each a short name, a job, and the folders or files it holds, each inside within. No two parts share a file.`,
		'Put a file in the part whose work it does, not the part its folder suggests. What it imports and what starts it tell you. If two parts would use each other, move the file that causes it.',
		'A file the product reads when it runs goes with the part that reads it, wherever its folder is: a scenario a command loads, a template, a fixture a shipped command reads.',
		'Spend the parts on the product. The code a user of the project runs gets parts in proportion to its size. What only keeps the repository going, such as build scripts, vendored code and agent setup, is one part at most. Leave out what is not code if it does not help, such as docs; ken lists it as in no part.',
		'List the parts in the order a newcomer should read them, the heart of the product first. A tour follows that order.',
		'A job is one sentence of about 80 characters with a verb. It says what the part does for whoever uses it, with no file names, flags or build steps. If you can only write a job as a list of nouns, the part is too big: split it.',
		'A job that needs the name of an outside tool or library says in a few words what that is, such as "pi, an agent SDK".',
		`Set the field about to what ${whereOf(level)} is, who uses it, and the one idea its maintainer would say first: one or two plain sentences, at most ${bounds.about} characters. ken sends back a layout without it.`,
		`Add at most ${bounds.arrows} arrows for which part uses which. Show the relation that matters when the code runs: one part calls the other, launches it as its own process, or reads its files. When a part launches another, quote the lines that launch it, down to the one that names its file. Use an import of types only when nothing stronger joins the two parts.`,
		'Give each arrow a short verb said from the part it starts at, so that the start part, the verb and the end part read as a sentence, such as "Server runs questions in Chat engine". A part that launches another "runs" or "launches" it. Never a passive verb such as "is used by".',
		'An arrow that says "imports" tells the reader little, so say what the start part does with the other. Give the arrow two quotes: the line that names the other part, such as the import, and the line where the code calls a name that import brings in. Then give the verb of that call, such as "checks each quote with". Where you find no such call, quote the import alone and use "imports".',
		'Each arrow quotes lines of code from a file of the part it starts at. At least one quote names a folder or file of the part it ends at, and any other quote uses a name that quote brings in. A comment does not count. Leave out an arrow you cannot quote that way.',
		`Set the field flows to at most ${bounds.flows} processes here that a diagram of steps would show better than the parts do, each as a short request of at most ${bounds.flow} characters, such as "How an order is paid". Name only what you read in the code, and leave the field out when there is none.`,
	]
}

// "Ask ken to explain it" on a part, and on a whole level. Plain code picked the parts and their order, so the model
// explains each in that order and does not choose. name is what the reader calls the level, or null for the whole
// project. parts are the ones to explain, and beside the ones of the level it leaves out, which the model reads to
// say how the parts connect. bounds and drawings are what show checks a brief against, so the model can pass first
// time.
export type ExplainLevel = {
	name: string | null
	// What the level is, in the line ken's model wrote when it named the parts.
	about: string | null
	head: string
	parts: { name: string; job: string; paths: string[] }[]
	beside: { name: string; job: string }[]
	arrows: { from: string; to: string; text: string }[]
	bounds: {
		lineWords: number
		fewestPoints: number
		points: number
		terms: number
		meansWords: number
		fewestQuestions: number
		questions: number
		label: number
	}
	drawings: Record<string, string>
}

export function explainQuestion(level: ExplainLevel): LensQuestion {
	const { parts, beside, arrows, bounds } = level
	const where = level.name ?? 'this project'
	const [only] = parts
	const one = parts.length === 1 && only !== undefined && beside.length > 0 ? only : null
	const part = (each: ExplainLevel['parts'][number], k: number) =>
		`- Part ${k + 1}, ${each.name} (${each.paths.join(', ')})${each.job ? `: ${each.job}` : ''}`
	const uses = arrows.map((arrow) => `${arrow.from} ${arrow.text} ${arrow.to}`)
	const others = beside.map((each) => `${each.name}${each.job ? ` (${each.job})` : ''}`)
	return {
		text: [
			one ? `Explain ${one.name}, a part of ${where}` : `Explain the parts of ${where}`,
			LIST_SAID,
			...(level.about ? [`- What ${where} is: ${level.about}`] : []),
			...parts.map(part),
			...(others.length > 0 ? [`- Beside ${one ? 'it' : 'them'}: ${others.join('; ')}.`] : []),
			...(uses.length > 0 ? [`- How the parts use each other: ${uses.join('; ')}.`] : []),
			'',
			`Read the code at HEAD (${level.head}) first. For each part, find what its user calls and follow that call to its end: what comes in, each step in order, and what goes out. Then send one show call for each part above, in that order, with brief: the part's number and what follows.`,
			BRIEF_STYLE,
			'line: one sentence on what the part does for whoever uses it. Start with what it does, not with the part that uses it.',
			`points: ${bounds.fewestPoints} to ${bounds.points} things to know, the ones a maintainer would tell a newcomer first. The first is the main path through the part: what comes in, the steps it takes, and what goes out. The others are what the part refuses, what it keeps, and the one choice in its design. ${pointRule(bounds)}`,
			...pointRules(level),
			`terms: up to ${bounds.terms} words a maintainer says when they talk about this part, which a newcomer has to learn: a thing the code names, such as a step, a kind of plugin or a kind of file. Take the word from the project's glossary or README when it has one. Not the name of one constant or one helper function. ${termRule(bounds)} Leave out the names of the parts.`,
			`questions: ${bounds.fewestQuestions} or ${bounds.questions} questions a person new to the part would ask next, one sentence each in plain words, that the code can answer: what it does for them, why it is built this way, what happens when something goes wrong, and how to use or change it. Such as "What happens when a save fails?". Name a function, a field or a table only when the question is about that thing.`,
			'Say how two parts connect in the words of the arrows, such as "Tests runs scenarios through Eval harness". Never use the order of the list for it, such as "the next part": I open each brief on its own.',
			...LAST_RULES,
			'ken adds each part to the record as a topic itself, so send no topics. Write nothing outside the briefs.',
		].join('\n'),
		empty: false,
	}
}

// A question about one concept, pressed or typed in its brief. about is the concept as its brief names it: what kind
// of thing it is, its name, its one line, the paths it holds when it is a part, and the lines its brief already tells
// with where each quotes, so the answer does not say them again and reads only the lines it needs.
export type AnswerAbout = {
	asked: string
	head: string
	about: {
		kind: string
		name: string
		line: string
		paths: string[]
		told: string[]
		knows: string | null
	}
	bounds: ExplainLevel['bounds']
	drawings: Record<string, string>
}

export function answerQuestion(question: AnswerAbout): LensQuestion {
	const { about, bounds } = question
	const places = about.paths.length > 0 ? ` (${about.paths.join(', ')})` : ''
	return {
		text: [
			question.asked,
			LIST_SAID,
			`- You ask this about the ${about.kind} ${about.name}${places}${about.line ? `: ${about.line}` : '.'}`,
			...(about.knows ? [`- Your map: ${about.knows}`] : []),
			...(about.told.length > 0
				? ['- Its brief already says, with the lines each point quotes:', ...about.told.map((line) => `  - ${line}`)]
				: []),
			'',
			`Read the code at HEAD (${question.head}) that decides the answer. Then answer with one show call, with brief: number 1 and what follows.`,
			BRIEF_STYLE,
			"Start at the depth the question asks for. Use the reader's map to decide which terms need an introduction. Opening a part or its code alone does not show understanding.",
			'line: the answer in one sentence.',
			`points: ${bounds.fewestPoints} to ${bounds.points} things to know that make up the answer, in the order they happen when the answer is a run of events. ${pointRule(bounds)}`,
			...pointRules(question),
			`terms: only a word the answer uses that a newcomer would not know, three at most. ${termRule(bounds)}`,
			'Send no questions. Do not say again what the brief already says.',
			'If the code does not decide the answer, say so in line, and send as points what the code does show.',
			...LAST_RULES,
			'Send no topics. Write nothing outside the brief.',
		].join('\n'),
		empty: false,
	}
}

// What every brief is told, whoever asks for it, so a part's brief and an answer read alike.
const BRIEF_STYLE =
	"Follow the reader's choice of pictures and words. Each point needs a short line, a drawing and a fuller explanation, so the reader can change how much they see. Use short, literal words. Mark the one concept a line is about in **bold**."

const pointRule = (bounds: ExplainLevel['bounds']) =>
	`One idea each. Give each a line of at most ${bounds.lineWords} words that is a whole sentence; more, one sentence that explains it: how it does that, or why; long, two or three sentences that go one level down; a drawing; and quotes. When long names three or more cases or names of the same kind, write one sentence and then each on its own line, starting with "- ", never a row of clauses joined by semicolons. Number the lines when they are steps in order.`

function pointRules({ bounds, drawings }: Pick<ExplainLevel, 'bounds' | 'drawings'>): string[] {
	const kinds = Object.entries(drawings).map(([kind, shows]) => `${kind} (${shows})`)
	return [
		'A point says only what its quoted lines show. Quote code where the work happens: the loop, the check, the table, or the function with its body. Not a comment, and not a signature alone: ken sends back a point that quotes only comments. Give each quote its path. Name a file or a function only in long, never in line or more.',
		`drawing: pick the kind that shows the point: ${kinds.join('; ')}. Give count for steps and loop, lit for steps, and a label of at most ${bounds.label} characters when one word helps. Pick dot when no kind fits. Never change what a point says so that a drawing fits it.`,
	]
}

const termRule = (bounds: ExplainLevel['bounds']) =>
	`Give each its name in the words people use for it, in lower case with spaces, such as "tool mode" for toolMode: never a name in camelCase, PascalCase or CAPITALS, and never a type, a constant or a function. The code's own name for it belongs only in quote. Give means: what it means in at most ${bounds.meansWords} words, and quote: one line where the code uses it.`

const LAST_RULES = [
	'Never write that I understand, know or have learned something. Say what the code does.',
	'If ken sends a point or a term back, fix it and send it again alone, in a brief with the same number.',
]

export function sinceWords(since: Since): string {
	if (since.kind === 'days') return since.days === 1 ? 'in the last day' : `in the last ${since.days} days`
	if (since.kind === 'day') return `since ${since.day}`
	return 'since my last question'
}

// A project with one commit has no two ends to name.
function ends(range: TimeRange): string {
	return range.base === range.head ? `in ${short(range.head)}` : `from ${short(range.base)} to ${short(range.head)}`
}

function fromFirst(range: TimeRange): string[] {
	if (!range.fromFirst || range.base === range.head) return []
	return [`- No commit is older than the start, so the project's first commit, ${short(range.base)}, is counted too.`]
}

function commitsSaid(commits: ChangeCommit[]): string {
	if (commits.length === 0) return 'ken found no commit to its files since then.'
	return `Commits to its files since then: ${commits.map((c) => `${short(c.hash)} by ${c.author} (${WHO[c.by]})`).join(', ')}.`
}

function commitLine(commit: ChangeCommit): string {
	return `- ${short(commit.hash)} by ${commit.author} (${WHO[commit.by]}) ${at(commit.date)}: ${commit.subject}`
}

function count(commits: number): string {
	return commits === 1 ? '1 commit' : `${commits} commits`
}

function short(hash: string): string {
	return hash.slice(0, 7)
}

// This question also identifies the saved explanation in the reader's history. Both commit ends and every path
// are part of it, so a new change or a different set of files gets a new explanation.
export function partChangeQuestion(part: string, range: Range, within: string[]): string {
	return [
		`What changed in ${part.replace(/\s+/g, ' ').trim()} for the people who use it?`,
		`Compare ${range.base} to ${range.head}. Use diff with path for each of these files or directories: ${JSON.stringify(within)}.`,
		'Lead with what changes for someone using this part. Include other changes they would notice, such as limits or error messages. Ground those effects in the diff and say when their purpose is unclear.',
	].join('\n')
}
