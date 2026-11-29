// The five kinds of entry in the project record: a piece of work, a decision, a topic, a note, and a level of the
// project's layout that ken's model named. An entry holds only checked facts. Its quotes passed verifyQuote, and its commits and authors come from git.
// A quote of a saved session is kept as ken checked it: the session's id, the message's number, who wrote it and when,
// and the quoted lines, which passed secretHider. No other text of the session reaches the record.
import { createHash } from 'node:crypto'
import type { Absence, Label, VerifiedGitQuote, VerifiedQuote } from '../checks/index.ts'
import type { Diagram, Layout } from '../diagram/index.ts'
import type { CommitHash, Range } from '../repo/index.ts'

// A short hash of the entry's content, so the same entry written twice has the same id.
export type EntryId = string & { readonly __brand: 'EntryId' }

export type Statement = { text: string; label: Label; quotes: VerifiedQuote[] }

// Git tells the owner from a collaborator by the author's email. It cannot tell the owner from the owner's agent
// without evidence such as a Co-authored-by trailer, so git alone never yields "owner": see whoDidIt.
export type Who = 'owner' | 'owner-agent' | 'collaborator' | 'unknown'

export const UNDO = ['easy', 'some-work', 'hard'] as const
export type Undo = (typeof UNDO)[number]

// The accepted answer that explained the work is kept as its summary, statements, risks and diagrams, so it can be
// shown again without a model. risks is null in a piece of work written before ken asked for them. first and last are
// the dates of the oldest and newest commit.
export type Work = {
	kind: 'work'
	title: string
	summary: string
	range: Range
	commits: { hash: string; by: Who }[]
	first: string
	last: string
	statements: Statement[]
	risks: Statement[] | null
	diagrams: Diagram[]
}

// A decision that a coding agent or the owner logged with "ken decide" as they made it. by is the name the caller gave,
// or null: ken never guesses it. head is the newest commit of the project checked out at that moment, read from git,
// or null before the first one. A commit that holds only ken's record does not count. It ties the decision to the
// piece of work that later covers it: see decisionWork.
export type Logged = { by: string | null; head: CommitHash | null }

// reason is why the option was chosen, with the lines it rests on, kept apart from quotes, which show what was chosen.
// It is null in a decision written before ken asked for one. ken sets the label, never the writer (see decisionLabel).
// A decision is "recorded" when it was written down as it was made: it carries logged, or its reason quotes a commit
// message. It is "from-the-session" when its reason quotes a saved session instead, and "inferred" otherwise. A
// decision says why, which is never a relation found by searching, so it is never "found-by-search". Only a logged
// decision has logged, so a decision written before ken decide reads as before. topic names the topic the decision
// belongs to, as the record names it, or is null. answer is the owner's "I have decided" on a decision that needed
// them: when, their note, and whether they keep what was chosen or want it changed. An answer saved before ken asked
// which has no outcome. ken writes it as a new entry that replaces the old one with the same content. absent is ken's
// search for the text the decision says is missing, which found nothing; only a decision that says so has it.
export type Decision = {
	kind: 'decision'
	question: string
	chosen: string
	reason: { text: string; quotes: VerifiedQuote[] } | null
	rejected: { option: string; reason: string }[]
	undo: Undo
	needsOwner: boolean
	label: Exclude<Label, 'found-by-search'>
	logged?: Logged
	quotes: VerifiedQuote[]
	work: EntryId | null
	topic: string | null
	answer: { at: string; note: string | null; outcome: Outcome | null } | null
	absent?: Absence
}

export const OUTCOMES = ['keep', 'change'] as const
export type Outcome = (typeof OUTCOMES)[number]

// A topic rests on lines of files, so a change to them shows: see noteFreshness.
export type Topic = { kind: 'topic'; name: string; quotes: VerifiedGitQuote[] }

// codeHash is a hash over the topic's quoted lines when the note was written. See noteFreshness.
export type Note = { kind: 'note'; topic: EntryId; text: string; codeHash: string }

// Every version of a layout stays, so the view at an old commit can pick the one that fit the code then.
export type Entry = Work | Decision | Topic | Note | Layout
export type Kind = Entry['kind']

// What the store holds. at is when ken wrote the entry and is not part of the id. replaces names the entry this one
// corrects; the old entry stays readable.
export type RecordEntry = Entry & { id: EntryId; at: string; replaces: EntryId | null }

// The id hashes the content and the entry it replaces, with keys in a fixed order, and leaves out at. So writing the
// same entry again gives the same id, and the store keeps one copy.
export function entryId(entry: Entry, replaces: EntryId | null): EntryId {
	return contentId({ ...entry, replaces })
}

// The store also hashes each line it reads, to find lines that were not written through append.
export function contentId(content: unknown): EntryId {
	return createHash('sha256').update(canonical(content)).digest('hex').slice(0, 12) as EntryId
}

function canonical(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
	if (typeof value === 'object' && value !== null) {
		const pairs = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
		return `{${pairs.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`
	}
	return JSON.stringify(value)
}
