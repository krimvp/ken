import type { Tool } from 'aigent/plugin'
import type { FileDiff, Hunk, Range, Repository } from '../../repo/index.ts'
import type { Elsewhere } from './elsewhere-text.ts'
import { pathOf, rangeAt } from './exploration-tools.ts'
import { readArgs, refuse, reply, short } from './tool-edge.ts'

const MAX_DIFF_CHARS = 60_000
const MAX_OVERVIEW_FILES = 200

// A diff that fits is shown whole. A larger one first comes as a list of files and hunk headers, and the model asks
// for one file at a time, so a big change never floods its context. The diff of a whole range ends with what elsewhere
// gives, the other places that use what changed; one file's diff does not.
export function diffTool(repo: Repository, elsewhere: Elsewhere): Tool {
	return {
		name: 'diff',
		description: `Show what changed from base to head, hunk by hunk, with line numbers. A diff over ${MAX_DIFF_CHARS} characters comes as a list of files and hunks; then ask for one file with path.`,
		parameters: {
			type: 'object',
			properties: {
				base: { type: 'string', description: 'The commit the change starts from, such as main or a merge commit^1' },
				head: { type: 'string', description: 'The last commit of the change, such as HEAD or a branch' },
				path: { type: 'string', description: 'Show changes to this file or under this directory' },
			},
			required: ['base', 'head'],
			additionalProperties: false,
		},
		async execute(args, ctx) {
			const read = readArgs(args, 'diff')
			const range = await rangeAt(repo, read.text('base'), read.text('head'), ctx.signal)
			if (range.kind !== 'ok') return range.result
			const rawPath = read.optionalText('path')
			const only = rawPath === undefined ? undefined : pathOf(rawPath)
			if (only !== undefined && only.kind !== 'ok') return only.result
			if (!only) {
				const text = await changeText(repo, range, MAX_DIFF_CHARS, ctx.signal)
				if (text === null) return refuse('The diff is too large to read. Ask for a shorter range.')
				const used = await elsewhere(range, ctx.signal)
				return reply(`${text}${used === null ? '' : `\n\n${used}`}`)
			}
			const diff = await repo.diff(range, ctx.signal, [only.path])
			if (diff.kind === 'too-large') return refuse('The diff is too large to read. Ask for a shorter range.')
			const { files } = diff
			if (files.length === 0) return refuse(`${only.path} did not change in this range.`)
			const full = files.map(renderFile).join('\n\n')
			if (files.length === 1) {
				const cut = full.length > MAX_DIFF_CHARS ? `\n[cut at ${MAX_DIFF_CHARS} characters]` : ''
				return reply(`${headerOf(range, files)}\n\n${full.slice(0, MAX_DIFF_CHARS)}${cut}`)
			}
			return reply(shown(range, files, MAX_DIFF_CHARS))
		},
	}
}

// The change of a whole range as the model reads it: every hunk when that fits in most characters, else its files and
// hunk headers, with the way to ask for one file. What the diff tool gives, and what a live note's question holds. Null
// when the diff is too large for git to give.
export async function changeText(
	repo: Repository,
	range: Range,
	most: number,
	signal?: AbortSignal,
): Promise<string | null> {
	const diff = await repo.diff(range, signal)
	return diff.kind === 'too-large' ? null : shown(range, diff.files, most)
}

function headerOf(range: Range, files: FileDiff[]): string {
	const hunks = files.reduce((sum, file) => sum + (file.kind === 'text' ? file.hunks.length : 0), 0)
	return [
		`Diff ${short(range.base)}..${short(range.head)}: ${files.length} files, ${hunks} hunks.`,
		`Lines with + are at head ${short(range.head)}. Lines with - are at base ${short(range.base)}. Quote either without the sign and the number.`,
	].join('\n')
}

function shown(range: Range, files: FileDiff[], most: number): string {
	const header = headerOf(range, files)
	const full = files.map(renderFile).join('\n\n')
	if (full.length <= most) return `${header}\n\n${full}`
	const overview = files.slice(0, MAX_OVERVIEW_FILES).map(renderOverview).join('\n')
	const more = files.length > MAX_OVERVIEW_FILES ? `\n... and ${files.length - MAX_OVERVIEW_FILES} more files` : ''
	return `${header}\nThe whole diff is ${full.length} characters, too long to show. Files and hunks:\n${overview}${more}\nCall diff again with path for each file you need, all in one turn.`
}

function renderFile(file: FileDiff): string {
	const name = file.oldPath === file.path ? file.path : `${file.path} (renamed from ${file.oldPath})`
	if (file.kind === 'binary') return `${name}: binary file, no lines to show`
	if (file.hunks.length === 0) return `${name}: no lines changed`
	return [name, ...file.hunks.flatMap(renderHunk)].join('\n')
}

function renderHunk(hunk: Hunk): string[] {
	let oldLine = hunk.oldStart
	let newLine = hunk.newStart
	const rows = hunk.lines.map((line) => {
		if (line.startsWith('+')) return `+${String(newLine++).padStart(6)}|${line.slice(1)}`
		if (line.startsWith('-')) return `-${String(oldLine++).padStart(6)}|${line.slice(1)}`
		return line
	})
	return [hunkHeader(hunk), ...rows]
}

function renderOverview(file: FileDiff): string {
	const name = file.oldPath === file.path ? file.path : `${file.path} (renamed from ${file.oldPath})`
	if (file.kind === 'binary') return `${name}: binary file`
	const added = file.hunks.reduce((sum, hunk) => sum + hunk.newLength, 0)
	const removed = file.hunks.reduce((sum, hunk) => sum + hunk.oldLength, 0)
	return [
		`${name}: ${file.hunks.length} hunks, +${added} -${removed}`,
		...file.hunks.map((h) => `  ${hunkHeader(h)}`),
	].join('\n')
}

export function hunkHeader(hunk: Hunk): string {
	return `@@ -${hunk.oldStart},${hunk.oldLength} +${hunk.newStart},${hunk.newLength} @@`
}
