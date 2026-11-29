import type { VerifiedQuote } from '../checks/index.ts'
import { diagramElements } from '../diagram/index.ts'
import type { Repository } from '../repo/index.ts'
import { decisionWork } from './decision-work.ts'
import type { Decision, Note, RecordEntry, Topic } from './entry.ts'
import type { RecordRead } from './file-record-store.ts'
import { noteFreshness } from './note-freshness.ts'

// One line per entry, for a list: its kind, id and what names it.
export function entryLine(entry: RecordEntry): string {
	const head = `${entry.kind} ${entry.id}`
	switch (entry.kind) {
		case 'work': {
			const commits = entry.commits.length === 1 ? '1 commit' : `${entry.commits.length} commits`
			return `${head} "${entry.title}", ${short(entry.range.base)}..${short(entry.range.head)}, ${commits}`
		}
		case 'decision':
			return `${head} "${entry.question}" [${decisionMark(entry)}]${withOwner(entry)}${entry.work ? `, in work ${entry.work}` : ''}`
		case 'topic':
			return `${head} "${entry.name}"`
		case 'note':
			return `${head}, on topic ${entry.topic}`
		case 'layout':
			return `${head} parts of ${entry.within.length === 0 ? 'the whole project' : entry.within.join(', ')}: ${entry.parts.map((part) => part.name).join(', ')}`
		default:
			return entry satisfies never
	}
}

// One entry in full, as plain text. Quotes print the way read_file prints lines, so a model can copy them back. A
// topic shows its newest note and whether that note still matches the code at HEAD.
export async function describeEntry(
	repo: Repository,
	record: RecordRead,
	entry: RecordEntry,
	signal?: AbortSignal,
): Promise<string> {
	const replacedBy = record.entries.find((other) => other.replaces === entry.id)
	// A replaced decision no longer waits on the owner: the entry that replaced it says where it stands.
	const head = entry.kind === 'decision' && replacedBy ? { ...entry, needsOwner: false } : entry
	const lines = [entryLine(head), `written ${entry.at}`]
	if (entry.replaces) lines.push(`replaces ${entry.replaces}`)
	if (replacedBy) {
		const answered = replacedBy.kind === 'decision' && replacedBy.answer !== null
		lines.push(
			`replaced by ${replacedBy.id}, ${answered ? "which holds the owner's answer" : 'the newer version of this entry'}`,
		)
	}
	switch (entry.kind) {
		case 'work': {
			lines.push(`range ${entry.range.base}..${entry.range.head}`, `dates ${entry.first} to ${entry.last}`)
			lines.push('commits, newest first, with who did each:')
			for (const commit of entry.commits) lines.push(`  ${commit.hash} ${commit.by}`)
			lines.push(`summary: ${entry.summary}`)
			for (const [index, statement] of entry.statements.entries()) {
				lines.push(
					`statement ${index + 1} [${statement.label}]: ${statement.text}`,
					...statement.quotes.flatMap(quoted),
				)
			}
			if (entry.risks?.length === 0) lines.push('risks: none found')
			for (const [index, risk] of (entry.risks ?? []).entries()) {
				lines.push(`risk ${index + 1} [${risk.label}]: ${risk.text}`, ...risk.quotes.flatMap(quoted))
			}
			for (const [index, diagram] of entry.diagrams.entries()) {
				lines.push(`diagram ${index + 1}, ${diagram.kind} [${diagram.label}]: ${diagram.title}`)
				for (const element of diagramElements(diagram)) {
					const label = element.label === null ? '' : ` [${element.label}]`
					const number = element.numbered ? `${element.number}.` : '-'
					lines.push(`  ${number} ${element.text}${label}`, ...element.quotes.flatMap(quoted))
				}
			}
			const decisions = record.current.filter(
				(other) => other.kind === 'decision' && decisionWork(other, record) === entry.id,
			)
			lines.push(
				decisions.length === 0 ? 'decisions: none' : 'decisions:',
				...decisions.map((d) => `  ${entryLine(d)}`),
			)
			break
		}
		case 'decision': {
			if (entry.logged) {
				const by = entry.logged.by === null ? '' : ` by ${entry.logged.by}`
				const head = entry.logged.head === null ? 'before the first commit' : `while HEAD was ${entry.logged.head}`
				lines.push(`logged with ken decide${by}, ${head}`)
			}
			const work = decisionWork(entry, record)
			if (work !== null && entry.work === null) {
				lines.push(`belongs to work ${work}: its range starts at or passes through the commit it was logged at`)
			}
			lines.push(`chosen: ${entry.chosen}`)
			if (entry.reason) lines.push(`reason: ${entry.reason.text}`, ...entry.reason.quotes.flatMap(quoted))
			if (entry.rejected.length === 0) lines.push('rejected: none shown in the code or the history')
			for (const rejected of entry.rejected) lines.push(`rejected: ${rejected.option}, because ${rejected.reason}`)
			lines.push(`undo: ${entry.undo}`)
			if (entry.answer) lines.push(...answerLines(entry.answer))
			else if (!entry.needsOwner) lines.push('needs the owner: no')
			else
				lines.push(
					`needs the owner: ${replacedBy ? 'it did when this was written' : 'yes, and the owner has not answered'}`,
				)
			if (entry.topic) lines.push(`topic: ${entry.topic}`)
			lines.push(...entry.quotes.flatMap(quoted))
			break
		}
		case 'topic': {
			lines.push(...entry.quotes.flatMap(quoted))
			const note = record.current.findLast((other) => other.kind === 'note' && other.topic === entry.id)
			if (note?.kind !== 'note') {
				lines.push('note: none')
				break
			}
			lines.push(await checkedNote(repo, entry, note, signal))
			break
		}
		case 'note': {
			const topic = record.entries.find((other) => other.id === entry.topic)
			lines.push(
				`code hash ${entry.codeHash}`,
				topic?.kind === 'topic'
					? await checkedNote(repo, topic, entry, signal)
					: `The topic is missing. ken cannot check whether this note still holds.\n${entry.text}`,
			)
			break
		}
		case 'layout':
			lines.push(`named at ${entry.drawnAt}`)
			for (const part of entry.parts) {
				lines.push(`part "${part.name}" (${part.places.map((place) => place.path).join(', ')}): ${part.job}`)
			}
			for (const arrow of entry.arrows) {
				lines.push(`arrow: ${arrow.from} ${arrow.text} ${arrow.to}`, ...arrow.quotes.flatMap(quoted))
			}
			break
		default:
			return entry satisfies never
	}
	return lines.join('\n')
}

async function checkedNote(repo: Repository, topic: Topic, note: Note & { id: string }, signal?: AbortSignal) {
	const freshness = await noteFreshness(repo, topic, note, signal)
	const state =
		freshness.kind === 'fresh'
			? 'fresh: the quoted code is unchanged at HEAD'
			: `stale: the quoted code changed at HEAD in ${freshness.changed.join(', ')}`
	return `note ${note.id}, ${state}:\n${note.text}`
}

// Which of the two kinds of recorded decision this is, so a reader can tell a logged one from a quoted message.
export function decisionMark(decision: Decision): string {
	const by = decision.logged?.by
	if (decision.logged) return by ? `recorded, logged by ${by}` : 'recorded, logged with ken decide'
	if (decision.label === 'recorded') return 'recorded from a commit message'
	return decision.label === 'from-the-session' ? 'from the session' : decision.label
}

const ANSWERED = {
	keep: 'the owner kept what was chosen',
	change: 'the owner asked for a change',
	none: 'the owner decided',
}

// Where a decision stands with the owner, for a list: answered, and how, or still waiting on them.
function withOwner(decision: Decision): string {
	if (decision.answer) return `, ${ANSWERED[decision.answer.outcome ?? 'none']}`
	return decision.needsOwner ? ', waits on the owner' : ''
}

// The owner's answer in the words of a reader who is not the owner: a coding agent and ken's model read this text.
export function answerLines(answer: NonNullable<Decision['answer']>): string[] {
	return [
		`answer: ${ANSWERED[answer.outcome ?? 'none']}, at ${answer.at}`,
		answer.note === null ? "the owner's note: none" : `the owner's note: ${answer.note}`,
	]
}

function quoted(quote: VerifiedQuote): string[] {
	const span =
		quote.startLine === quote.endLine ? `line ${quote.startLine}` : `lines ${quote.startLine}-${quote.endLine}`
	const rows = quote.text.split('\n').map((text, offset) => `${String(quote.startLine + offset).padStart(6)}|${text}`)
	return [`  quote ${sourceOf(quote)}, ${span}:`, ...rows]
}

function sourceOf(quote: VerifiedQuote): string {
	if ('session' in quote) {
		const who = quote.by === 'user' ? 'the user' : 'your coding agent'
		return `session ${quote.session}, message ${quote.message} by ${who} at ${quote.at}`
	}
	return quote.path === null ? `the message of ${quote.commit}` : `${quote.path} at ${quote.commit}`
}

function short(commit: string): string {
	return commit.slice(0, 12)
}
