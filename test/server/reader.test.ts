import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileRecordStore } from '../../src/record/index.ts'
import { gitRepository } from '../../src/repo/index.ts'
import { buildRepository } from '../fixtures/build-repository.ts'
import { call, json, openKen, readerHome } from '../fixtures/ken-server.ts'

type Box = { name: string; knows: { level: string; since: number } }

async function levelOf(server: Parameters<typeof json>[0], name: string): Promise<string | undefined> {
	const { look } = await json(server, '/api/layout?change=none')
	return look.boxes.find((box: Box) => box.name === name)?.knows.level
}

test('what the page says the reader looked at is refused when ken cannot place it, written once when sent twice, shown on the part and in what ken recorded, and written again once the reader took it back', async () => {
	const { root, hashes } = buildRepository([
		{ message: 'feat: start', files: { 'src/a/x.ts': 'x\n', 'src/b/y.ts': 'y\n' } },
	])
	const server = await openKen(root, readerHome())
	const refused = [
		{ did: 'read', paths: ['../outside'], shown: 10_000 },
		{ did: 'read', paths: ['src/nowhere'], shown: 10_000 },
		{ did: 'skimmed', paths: ['src'] },
		{ did: 'read', paths: [], shown: 10_000 },
		{ did: 'read', paths: Array.from({ length: 201 }, () => 'src'), shown: 10_000 },
		{ did: 'read', paths: ['src'], shown: 9_999 },
		{ did: 'change', paths: ['src/a/x.ts'], change: { base: hashes[0], head: 'nope' } },
		{ did: 'set', paths: ['src'] },
		{ did: 'set', level: 'expert', paths: ['src'] },
		{ did: 'undo', at: '2026-01-01T00:00:00.000Z' },
	]
	for (const body of refused) {
		assert.equal((await call(server, '/api/seen', body)).status, 400, JSON.stringify(body).slice(0, 80))
	}
	assert.equal(await levelOf(server, 'src'), 'new')

	const said = { did: 'said', paths: ['src'] }
	assert.deepEqual(await json(server, '/api/seen', said), { written: true })
	assert.deepEqual(await json(server, '/api/seen', said), { written: false })
	const reader = await json(server, '/api/reader')
	assert.deepEqual(
		reader.learned.map((each: { did: string; part: string }) => [each.did, each.part]),
		[['said', 'src']],
	)
	assert.equal(reader.lastVisit, null, 'a line written a moment ago is this visit')
	const [line, ...more] = readFileSync(reader.file, 'utf8').trim().split('\n')
	assert.deepEqual(more, [])
	assert.deepEqual([JSON.parse(line ?? '').head, JSON.parse(line ?? '').paths], [hashes[0], ['src']])

	const view = await json(server, '/api/layout?change=none')
	assert.equal(view.look.boxes[0].knows.level, 'said')
	assert.deepEqual(
		view.levels.map((each: { level: string }) => each.level),
		['new', 'seen', 'read', 'code', 'said'],
	)
	assert.ok(view.levels.every((each: { label: string }) => each.label.length > 0))

	assert.deepEqual(await json(server, '/api/seen', { did: 'forgot', paths: ['src'] }), { written: true })
	assert.equal(await levelOf(server, 'src'), 'seen')
	assert.deepEqual(await json(server, '/api/seen', said), { written: true }, 'said again after taking it back')
	assert.equal(await levelOf(server, 'src'), 'said')
})

// A project whose model-named part "MCP adapter" sat in mcp, which a later commit moved to pkg/mcp.
async function movedPart(): Promise<string> {
	const { root } = buildRepository([
		{ message: 'feat: start', files: { 'mcp/serve.ts': 'serve()\n', 'src/core/run.ts': 'run()\n' } },
	])
	const parts = [
		{ name: 'MCP adapter', job: 'Serves the tools', paths: ['mcp'] },
		{ name: 'Core', job: 'Runs the work', paths: ['src/core'] },
	]
	const named = await fileRecordStore(root, gitRepository(root)).append(
		[{ kind: 'layout', within: [], at: 'HEAD', parts, arrows: [] }],
		'project',
	)
	if (named.kind !== 'appended') assert.fail(named.problems.join(' '))
	const git = (args: string[]) => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd: root })
	mkdirSync(path.join(root, 'pkg'))
	git(['mv', 'mcp', 'pkg/mcp'])
	git(['commit', '-qm', 'refactor: move mcp under pkg'])
	return root
}

test('a part ken named whose folder has since moved away can still be corrected, while its brief does not count as read', async () => {
	const root = await movedPart()
	const server = await openKen(root, readerHome())
	assert.equal(await levelOf(server, 'MCP adapter'), 'new')
	assert.deepEqual(await json(server, '/api/seen', { did: 'set', level: 'read', paths: ['mcp'] }), { written: true })
	assert.equal(await levelOf(server, 'MCP adapter'), 'read')
	assert.deepEqual(await json(server, '/api/seen', { did: 'said', paths: ['mcp'] }), { written: true })
	assert.equal(await levelOf(server, 'MCP adapter'), 'said')

	const brief = await call(server, '/api/seen', { did: 'read', paths: ['mcp'], shown: 10_000 })
	assert.equal(brief.status, 400, 'a brief of code that is gone says nothing of the code as it is now')
	const nowhere = await call(server, '/api/seen', { did: 'said', paths: ['plugins'] })
	assert.equal(nowhere.status, 400, 'a path no part ever held is still refused')
})

test("the brief of a part whose folder moved away offers no run of ken's model, while a part still in place offers one", async () => {
	const server = await openKen(await movedPart(), readerHome())
	const briefOf = async (part: string) =>
		await json(server, `/api/brief?concept=${encodeURIComponent(`part::${part}`)}`)
	assert.equal((await briefOf('MCP adapter')).explain, null)
	assert.deepEqual((await briefOf('Core')).explain, { lens: { kind: 'explain', within: [], part: 'Core' } })
})

test('a line the reader takes back counts for nothing and leaves what ken recorded, while the file keeps it and the line that took it back', async () => {
	const { root } = buildRepository([{ message: 'feat: start', files: { 'src/a/x.ts': 'x\n', 'src/b/y.ts': 'y\n' } }])
	const server = await openKen(root, readerHome())
	await json(server, '/api/seen', { did: 'read', paths: ['src/a/x.ts'], shown: 10_000 })
	await json(server, '/api/seen', { did: 'set', level: 'code', paths: ['src'] })
	assert.equal(await levelOf(server, 'src'), 'code')

	const before = await json(server, '/api/reader')
	const [correction] = before.learned
	assert.equal(correction.did, 'set')
	assert.deepEqual(await json(server, '/api/seen', { did: 'undo', at: correction.at }), { written: true })
	assert.deepEqual(await json(server, '/api/seen', { did: 'undo', at: correction.at }), { written: false })

	assert.equal(await levelOf(server, 'src'), 'read', 'what the correction replaced counts again')
	const after = await json(server, '/api/reader')
	assert.deepEqual(
		after.learned.map((each: { did: string }) => each.did),
		['read'],
	)
	assert.equal(readFileSync(after.file, 'utf8').trim().split('\n').length, 3, 'the file only grows')
})

test('a reader who comes back after a commit landed is offered what landed since they last looked, before any span of days', async () => {
	const { root, hashes } = buildRepository([
		{ message: 'feat: start', files: { 'src/a/x.ts': 'x\n' } },
		{ message: 'fix: change a', files: { 'src/a/x.ts': 'x2\n' } },
	])
	const server = await openKen(root, readerHome())
	const fresh = await json(server, '/api/layout?change=none')
	assert.equal(fresh.wayIn.suggested, 'learn', 'ken has not met this reader')

	// The reader read the part on an earlier visit, when the project was at its first commit.
	const { file } = await json(server, '/api/reader')
	const at = '2026-01-01T12:00:00.000Z'
	mkdirSync(path.dirname(file), { recursive: true })
	writeFileSync(file, `${JSON.stringify({ at, did: 'read', paths: ['src'], head: hashes[0] })}\n`)

	const back = await json(server, '/api/layout?change=none')
	assert.equal(back.wayIn.suggested, 'catch-up')
	assert.equal(back.changes[0].change, `${hashes[0]}..${hashes[1]}`)
	assert.equal((await json(server, '/api/reader')).lastVisit, at)
})

test('a long visit stays one visit, so the last visit is the one before the gap, not an hour ago in this one', async () => {
	const { root, hashes } = buildRepository([{ message: 'feat: start', files: { 'src/a/x.ts': 'x\n' } }])
	const server = await openKen(root, readerHome())
	const { file } = await json(server, '/api/reader')
	const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
	const before = ago(300)
	// This visit began 75 minutes ago, with a line at most 25 minutes after the one before.
	const lines = [before, ago(75), ago(50), ago(25), ago(1)].map((at) => ({
		at,
		did: 'opened',
		paths: ['src'],
		head: hashes[0],
	}))
	mkdirSync(path.dirname(file), { recursive: true })
	writeFileSync(file, lines.map((line) => `${JSON.stringify(line)}\n`).join(''))
	assert.equal((await json(server, '/api/reader')).lastVisit, before)
})

test('a file of what the reader looked at that ken cannot read leaves the page whole and says what ken could not read', async () => {
	const { root } = buildRepository([{ message: 'feat: start', files: { 'src/a/x.ts': 'x\n' } }])
	const server = await openKen(root, readerHome())
	const { file } = await json(server, '/api/reader')
	// A folder where the file should be: reading it fails with something other than "missing".
	mkdirSync(file, { recursive: true })
	assert.equal(await levelOf(server, 'src'), 'new', 'the layout still opens')
	const reader = await json(server, '/api/reader')
	assert.deepEqual(reader.learned, [])
	assert.match(reader.problems.join(' '), /ken could not read/)
})
