// The plan's hunk coverage check: an answer about a range of commits should quote every hunk the range changed.
// This lists the hunks the answer left out, so the agent can explain them or say why it skipped them.
import {
	type CommitHash,
	type Hunk,
	type NoCommit,
	type Range,
	type Refused,
	type Repository,
	resolveRange,
	type TooLarge,
	type Unrelated,
} from '../repo/index.ts'
import { checkQuote, type VerifiedGitQuote } from './quote-check.ts'

export type ChangedHunk = { path: string; oldPath: string; hunk: Hunk }

// A binary file has no lines to quote, so it is listed on its own instead of as a hunk that can never be covered.
export type Coverage =
	| { kind: 'ok'; covered: ChangedHunk[]; uncovered: ChangedHunk[]; binary: string[] }
	| Refused
	| NoCommit
	| Unrelated
	| TooLarge

export async function checkCoverage(
	repo: Repository,
	scope: { base: string; head: string },
	quotes: VerifiedGitQuote[],
	signal?: AbortSignal,
): Promise<Coverage> {
	const resolved = await resolveRange(repo, scope, signal)
	if (resolved.kind !== 'ok') return resolved
	const diff = await repo.diff(resolved.range, signal)
	if (diff.kind !== 'ok') return diff

	const binary: string[] = []
	const all: ChangedHunk[] = []
	for (const file of diff.files) {
		if (file.kind === 'binary') binary.push(file.path)
		else all.push(...file.hunks.map((hunk) => ({ path: file.path, oldPath: file.oldPath, hunk })))
	}
	const covered = await quotedHunks(repo, all, resolved.range, quotes, signal)
	const uncovered = all.filter((hunk) => !covered.includes(hunk))
	return { kind: 'ok', covered, uncovered, binary }
}

// The hunks of a change that the quotes overlap. A quote counts where its lines stand at the end of the change,
// whichever commit it was made at: a walkthrough quotes each line at the commit inside the change that wrote it, not
// at the head. A hunk that only deletes has no lines at head, so only a quote whose lines stand at base can cover it.
// A quote of a commit message has no path, so it covers no hunk.
export async function quotedHunks(
	repo: Repository,
	hunks: ChangedHunk[],
	range: Range,
	quotes: VerifiedGitQuote[],
	signal?: AbortSignal,
): Promise<ChangedHunk[]> {
	const [atHead, atBase] = await Promise.all([
		carried(repo, quotes, range.head, signal),
		carried(repo, quotes, range.base, signal),
	])
	return hunks.filter(({ path, oldPath, hunk }) => {
		const [spans, file, start, length] =
			hunk.newLength === 0
				? [atBase, oldPath, hunk.oldStart, hunk.oldLength]
				: [atHead, path, hunk.newStart, hunk.newLength]
		return spans.some((span) => span.path === file && span.startLine < start + length && span.endLine >= start)
	})
}

type Span = { path: string | null; startLine: number; endLine: number }

// Where each quote's lines stand at another commit. git's diff from the quote's commit to that one says so: under the
// file's name there, shifted by the blocks changed above them. When that diff touches the lines, a commit in between
// changed or moved them. Changed lines stand nowhere. Moved lines stand where the file there holds the same text, if
// it holds it once: with two places, nothing says which one the quote meant.
// The diff is limited to the files quoted at that commit. A diff of the whole tree is slow on a large project, and
// over 1 MB the repository does not keep it.
// shortcut: each quote, and each walkthrough step after it, asks for its commit's diff again and relies on the
// repository to keep a diff it has run, which it does up to 1 MB. Carry the quotes once per reply if the quoted files
// change by more than that.
async function carried(
	repo: Repository,
	quotes: VerifiedGitQuote[],
	to: CommitHash,
	signal?: AbortSignal,
): Promise<Span[]> {
	const spans: Span[] = []
	for (const quote of quotes) {
		if (quote.path === null) continue
		if (quote.commit === to) {
			spans.push(quote)
			continue
		}
		const quoted = quotes.flatMap((each) => (each.commit === quote.commit && each.path !== null ? [each.path] : []))
		const diff = await repo.diff({ base: quote.commit, head: to }, signal, quoted)
		if (diff.kind !== 'ok') continue
		const file = diff.files.find((each) => each.oldPath === quote.path)
		if (file?.kind === 'binary') continue
		const path = file?.path ?? quote.path
		const shift = shiftOf(file?.hunks ?? [], quote)
		if (shift !== null) {
			spans.push({ path, startLine: quote.startLine + shift, endLine: quote.endLine + shift })
			continue
		}
		const moved = await checkQuote(repo, { path, commit: to, text: quote.text }, signal)
		if (moved.kind === 'verified' && moved.alsoAt.length === 0) spans.push(moved.quote)
	}
	return spans
}

// How far the hunks above the lines shift them, or null when a hunk touches them.
function shiftOf(hunks: Hunk[], { startLine, endLine }: Span): number | null {
	let shift = 0
	for (const hunk of hunks) {
		// git numbers a hunk that only adds lines by the line it adds them after, so it touches a quote only when that
		// line and the next are both quoted.
		const [first, last] =
			hunk.oldLength === 0 ? [hunk.oldStart + 1, hunk.oldStart] : [hunk.oldStart, hunk.oldStart + hunk.oldLength - 1]
		if (last < startLine) shift += hunk.newLength - hunk.oldLength
		else if (first <= endLine) return null
	}
	return shift
}
