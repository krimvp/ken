// A level of the project's layout as ken's model names it: 2 to 6 parts, each a name, a one-line job and the paths it
// holds, and at most 8 arrows between them. ken checks every path with git, and every arrow rests on quoted lines of
// code in a file of the part it starts at. One of them names a folder or file of the part it ends at, as an import
// line does, and any other uses a name that line brings in, so the model can quote the call its verb is about. ken
// checks the quoted code. The model supplies the verb. The git id of each path tells ken which
// parts changed since the model named them. An arrow is checked alone: one that fails is left out and the parts stand,
// since no arrow is a guess and a reader with the parts and no arrow has more than a reader with nothing.
import { type GitQuote, type VerifiedGitQuote, verifyGitQuote } from '../checks/index.ts'
import { type CommitHash, KEN_FOLDER, type ObjectId, parsePath, type RepoPath, type Repository } from '../repo/index.ts'
import { checkViews, type ViewsDraft, viewsDraft } from './views/check-views.ts'
import type { Views } from './views/views.ts'

export type Place = { path: RepoPath; id: ObjectId }
export type Part = { name: string; job: string; places: Place[] }
export type PartArrow = { from: string; to: string; text: string; quotes: VerifiedGitQuote[] }

// within is the paths this level shows the inside of, sorted, and empty for the whole project. A part opens the level
// whose within is the part's paths, so zoom is a lookup with nothing to keep in step. about is the model's sentence or
// two on the level as a whole. asked is the reader's own words when ken drew the level because they asked for another
// way to show it: plain code sets it, never the model. flows are the processes of the level the model finds worth a
// diagram of their own, each a short request such as "How an order is paid", which the page offers to draw. A
// layout stored before ken kept one of these has none, and a layout without one has no such key, so its id in the
// record stays what it was.
export type Layout = {
	kind: 'layout'
	within: RepoPath[]
	drawnAt: CommitHash
	parts: Part[]
	arrows: PartArrow[]
	about?: string
	asked?: string
	flows?: string[]
	views?: Views
}

// at is the commit the model read, HEAD when left out.
export type LayoutDraft = {
	within: string[]
	at: string | undefined
	parts: { name: string; job: string; paths: string[] }[]
	arrows: { from: string; to: string; text: string; quotes: GitQuote[] }[]
	about?: string | undefined
	asked?: string | undefined
	flows?: string[] | undefined
	views?: ViewsDraft | undefined
}

export const LAYOUT_BOUNDS = {
	fewest: 2,
	parts: 6,
	arrows: 8,
	quotes: 3,
	name: 40,
	job: 120,
	text: 40,
	about: 240,
	asked: 300,
	flows: 3,
	flow: 60,
} as const

// leftOut says why each arrow ken left out did not pass. The layout holds only the arrows that did.
export type LayoutCheck = { kind: 'ok'; layout: Layout; leftOut: string[] } | { kind: 'refused'; problems: string[] }

// Refuses with every problem of the level and its parts. where names the layout in each problem, such as "The
// layout". needsAbout is true for a layout ken's model sends now, and false for one the record holds, which may be
// older than the rule.
export async function checkLayout(
	repo: Repository,
	draft: LayoutDraft,
	{ where, needsAbout }: { where: string; needsAbout: boolean },
	signal?: AbortSignal,
): Promise<LayoutCheck> {
	const problems: string[] = []
	const say = (problem: string) => problems.push(`${where}: ${problem}`)
	const ref = draft.at?.trim() || 'HEAD'
	const at = await repo.resolve(ref, signal)
	if (at.kind !== 'ok') return { kind: 'refused', problems: [`${where}: "${ref}" is not a commit of this project.`] }
	const listed = await repo.listFiles(at.commit, signal)
	if (listed.kind !== 'ok')
		return { kind: 'refused', problems: [`${where}: the project has too many files to lay out.`] }
	const files = listed.paths.filter((file) => !under(file, KEN_FOLDER))

	const within = pathsOf(draft.within, 'within', say)
	const { fewest, parts: most, arrows: mostArrows, quotes: mostQuotes } = LAYOUT_BOUNDS
	if (draft.parts.length < fewest || draft.parts.length > most) {
		say(`it has ${draft.parts.length} parts. Name ${fewest} to ${most}.`)
	}
	if (draft.arrows.length > mostArrows) say(`it has ${draft.arrows.length} arrows. Keep it to ${mostArrows}.`)
	for (const place of within) {
		if (!files.some((file) => under(file, place)))
			say(`within names ${place}, which holds no file at ${short(at.commit)}.`)
	}
	const about = draft.about?.trim() || undefined
	const asked = draft.asked?.trim() || undefined
	if (needsAbout && !about) {
		say(
			'it does not say what the level is. Set the field about to what it is, who uses it, and the one idea its maintainer would say first.',
		)
	}
	for (const [what, text, most] of [
		['about', about, LAYOUT_BOUNDS.about],
		["the reader's request", asked, LAYOUT_BOUNDS.asked],
	] as const) {
		if (text && text.length > most) say(`${what} has ${text.length} characters. Keep it to ${most}.`)
	}

	const flows = (draft.flows ?? []).map((flow) => flow.trim()).filter((flow) => flow !== '')
	if (flows.length > LAYOUT_BOUNDS.flows) say(`it names ${flows.length} flows. Keep it to ${LAYOUT_BOUNDS.flows}.`)
	for (const flow of flows) {
		if (flow.length > LAYOUT_BOUNDS.flow) {
			say(`the flow "${flow}" has ${flow.length} characters. Keep it to ${LAYOUT_BOUNDS.flow}.`)
		}
	}

	const parts = draft.parts.map((part, index) => {
		const name = part.name.trim()
		const field = `part ${index + 1} ("${name}")`
		limit(field, 'name', name, LAYOUT_BOUNDS.name, say)
		limit(field, 'job', part.job.trim(), LAYOUT_BOUNDS.job, say)
		if (part.paths.length === 0) say(`${field} holds no path.`)
		const paths = pathsOf(part.paths, field, say)
		for (const place of paths) {
			if (!files.some((file) => under(file, place))) say(`${field}: ${place} holds no file at ${short(at.commit)}.`)
			else if (within.length > 0 && !within.some((scope) => under(place, scope)))
				say(`${field}: ${place} is outside ${within.join(', ')}, the paths this level shows.`)
		}
		return { name, job: part.job.trim(), paths }
	})
	for (const [index, part] of parts.entries()) {
		for (const other of parts.slice(index + 1)) {
			if (sameName(part.name, other.name)) say(`two parts are named "${part.name}". Give each its own name.`)
			const shared = part.paths.find((place) => other.paths.some((each) => under(place, each) || under(each, place)))
			if (shared !== undefined) say(`"${part.name}" and "${other.name}" share ${shared}. A file sits in one part.`)
		}
	}

	const partNamed = (name: string) => parts.find((part) => sameName(part.name, name))
	const arrows: PartArrow[] = []
	const leftOut: string[] = []
	for (const [index, arrow] of draft.arrows.entries()) {
		const own: string[] = []
		const leave = (problem: string) => own.push(`${where}: ${problem}`)
		const field = `arrow ${index + 1} (${arrow.from} ${arrow.text} ${arrow.to})`
		const from = partNamed(arrow.from)
		const to = partNamed(arrow.to)
		limit(field, 'text', arrow.text.trim(), LAYOUT_BOUNDS.text, leave)
		if (!from) leave(`${field} starts at "${arrow.from}", which is no part.`)
		if (!to) leave(`${field} ends at "${arrow.to}", which is no part.`)
		if (from && from === to) leave(`${field} goes from a part to itself.`)
		if (arrow.quotes.length === 0) {
			leave(`${field} has no quote. Quote the lines in ${arrow.from} that use ${arrow.to}, such as an import line.`)
		}
		if (arrow.quotes.length > mostQuotes) leave(`${field} has ${arrow.quotes.length} quotes. Keep it to ${mostQuotes}.`)
		const quotes: VerifiedGitQuote[] = []
		// The quotes of code that do not name the part the arrow ends at, each with how its problems call it.
		const others: { which: string; text: string; path: string | null }[] = []
		for (const [at, quote] of arrow.quotes.entries()) {
			const verdict = await verifyGitQuote(repo, quote, signal)
			const which = `${field}, quote ${at + 1}`
			if (verdict.kind !== 'verified') {
				leave(`${which}: ${verdict.problem}`)
				continue
			}
			const { path, text } = verdict.quote
			if (from && (path === null || !from.paths.some((place) => under(path, place)))) {
				leave(
					`${which} is from ${path ?? 'a commit message'}, which is not in ${from.name}. Quote a file of the part the arrow starts at.`,
				)
			}
			if (onlyComments(text)) {
				leave(`${which} holds only comments. Quote a line of code that uses ${arrow.to}, such as an import line.`)
			} else if (to && !namesPart(text, to.paths)) {
				others.push({ which, text, path })
			}
			quotes.push(verdict.quote)
		}
		if (to) {
			const naming = quotes.filter((quote) => !onlyComments(quote.text) && namesPart(quote.text, to.paths))
			const brought = new Set(naming.flatMap((quote) => namesIn(quote.text)))
			if (naming.length === 0 && others.length > 0) {
				leave(
					`${field} names no folder or file of ${to.name} (${to.paths.map(segment).join(', ')}) in any quote. Quote a line that does, such as an import line.`,
				)
			} else {
				for (const { which, text, path } of others) {
					const beside = naming.some((quote) => quote.path === path)
					if (beside && namesIn(text).some((name) => brought.has(name))) continue
					leave(
						`${which} neither names a folder or file of ${to.name} nor uses a name the quote that does brings in. Quote the line where ${arrow.from} calls what it imports from ${to.name}, in the file that imports it, or leave this quote out.`,
					)
				}
			}
		}
		if (own.length > 0) leftOut.push(...own)
		else if (from && to) arrows.push({ from: from.name, to: to.name, text: arrow.text.trim(), quotes })
	}

	// The record holds only checked items, so a stored layout with one item that no longer passes is refused whole.
	const views = draft.views && (await checkViews(repo, draft.views, { parts: parts.map((part) => part.name) }, signal))
	if (views && within.length > 0) say('only the top level has the drawings "In its world" and "Where it runs".')
	for (const each of views?.sentBack ?? []) problems.push(...each.problems.map((problem) => `${where}: ${problem}`))

	if (problems.length > 0) return { kind: 'refused', problems }
	const places = parts.flatMap((part) => part.paths)
	const ids = await repo.objectIds(at.commit, places, signal)
	const idOf = new Map(places.map((place, index) => [place, ids[index]]))
	return {
		kind: 'ok',
		leftOut,
		layout: {
			kind: 'layout',
			within: [...new Set(within)].sort(),
			drawnAt: at.commit,
			parts: parts.map((part) => ({
				name: part.name,
				job: part.job,
				// Every path holds a file at drawnAt, checked above, so git has an id for each.
				places: part.paths.map((place) => ({ path: place, id: idOf.get(place) ?? ('' as ObjectId) })),
			})),
			arrows,
			...(about ? { about } : {}),
			...(asked ? { asked } : {}),
			...(flows.length > 0 ? { flows } : {}),
			...(views ? { views: views.views } : {}),
		},
	}
}

// The draft that checks back to the same layout, so the project record can check a stored one again.
export function layoutDraft(layout: Layout): LayoutDraft {
	return {
		within: layout.within,
		at: layout.drawnAt,
		parts: layout.parts.map((part) => ({ name: part.name, job: part.job, paths: part.places.map((p) => p.path) })),
		arrows: layout.arrows.map((arrow) => ({
			from: arrow.from,
			to: arrow.to,
			text: arrow.text,
			quotes: arrow.quotes.map((quote) => ({
				path: quote.path,
				commit: quote.commit,
				text: quote.text,
				line: quote.startLine,
			})),
		})),
		about: layout.about,
		asked: layout.asked,
		flows: layout.flows,
		views: layout.views && viewsDraft(layout.views),
	}
}

export function under(file: string, place: string): boolean {
	return place === '' || file === place || file.startsWith(`${place}/`)
}

// A line names a part when it holds the last segment of one of the part's paths, without its extension, in any case, as
// a whole word: "record" in "../record/index.ts", never "pi" in "api". An import line does; "calls the stores" does not.
function namesPart(text: string, paths: string[]): boolean {
	return paths.some((place) => {
		const name = segment(place).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
		return new RegExp(`(^|[^a-z0-9])${name}([^a-z0-9]|$)`, 'i').test(text)
	})
}

// The names a quote holds that could be what one part brings in from another: its words of three letters or more
// outside comments, without the words every import line has. Of a quoted path only the last segment counts, as a Go
// package is called by it, so a folder on the way there is no name. By plain text, with no parser.
// shortcut: every word of an import that spans lines counts as brought, upgrade when a wrong verb gets through.
const NOT_BROUGHT = new Set(
	'import from export const let var type typeof require include use using as default package func def class return await async new function public private static void this self index src lib mod crate super pkg internal main init test spec ts tsx js jsx mjs cjs py go rs java kt rb php cs cpp hpp json'.split(
		' ',
	),
)

function namesIn(text: string): string[] {
	const code = text
		.split('\n')
		.filter((line) => !onlyComments(line))
		.map((line) => line.replace(/\s(\/\/|#)\s.*$/, ''))
		.join('\n')
		.replace(/(["'`])((?:(?!\1).)*)\1/g, (_, __, inside: string) => ` ${segment(inside)} `)
	return (code.match(/[A-Za-z_$][\w$]{2,}/g) ?? []).filter((name) => !NOT_BROUGHT.has(name.toLowerCase()))
}

// By plain text, with no parser: a line whose trimmed start opens a comment in a common language. C's preprocessor
// lines, such as #include and #define, and Rust's attributes, #[ and #![, start with # and are code.
const COMMENT =
	/^(\/\/|\/\*|\*|--|;|#(?!\s*(include|import|define|undef|if|ifdef|ifndef|else|elif|endif|pragma)\b|!?\[))/

export function onlyComments(text: string): boolean {
	return text
		.split('\n')
		.map((line) => line.trim())
		.filter((line) => line !== '')
		.every((line) => COMMENT.test(line))
}

function segment(place: string): string {
	const last = place.split('/').at(-1) ?? place
	const dot = last.lastIndexOf('.')
	return dot > 0 ? last.slice(0, dot) : last
}

function pathsOf(raw: string[], field: string, say: (problem: string) => void): RepoPath[] {
	return raw.flatMap((each) => {
		const parsed = parsePath(each)
		if (parsed.kind === 'ok') return [parsed.path]
		say(`${field}: ${parsed.reason}.`)
		return []
	})
}

function limit(field: string, what: string, value: string, most: number, say: (problem: string) => void) {
	if (value === '') say(`${field} has no ${what}.`)
	else if (value.length > most) say(`${field}: the ${what} has ${value.length} characters. Keep it under ${most}.`)
}

function sameName(a: string, b: string): boolean {
	return a.trim().toLowerCase() === b.trim().toLowerCase()
}

function short(commit: CommitHash): string {
	return commit.slice(0, 7)
}
