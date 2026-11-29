import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { fileRecordStore } from '../../src/record/index.ts'
import { gitRepository } from '../../src/repo/index.ts'
import { buildRepository } from '../fixtures/build-repository.ts'
import { ask, call, json, openKen, readerHome } from '../fixtures/ken-server.ts'
import { scriptedModel } from '../fixtures/scripted-model.ts'

// The page is plain JavaScript in the browser, so the test loads it by path and gives it what a browser would.
type Seen = { watch: () => void }
const PAGE = path.join(import.meta.dirname, '../../src/page')
const { homeSeen }: { homeSeen: (app: object, loads: object) => Seen } = await import(path.join(PAGE, 'level/seen.js'))
type Found = { kind: string }
type Store = { get: (id: string, then: () => void) => Found }
const { briefStore }: { briefStore: (app: object) => Store } = await import(path.join(PAGE, 'brief/briefs.js'))
const {
	briefActions,
	freshBrief,
}: { briefActions: (app: object) => { readPaths: () => string[] | null }; freshBrief: () => { id: string | null } } =
	await import(path.join(PAGE, 'brief/brief-actions.js'))

test('a brief left open for the whole wait is marked read even when the browser fires the timer a millisecond early', async () => {
	const { root } = buildRepository([{ message: 'feat: start', files: { 'src/core/run.ts': 'run()\n' } }])
	const server = await openKen(root, readerHome())
	const { readMs } = await json(server, '/api/state')
	const sent: object[] = []
	const app = {
		state: { readMs },
		render() {},
		briefPaths: () => ['src/core'],
		post: async (_route: string, body: object) => {
			sent.push(body)
			return { written: false }
		},
	}

	const real = { setTimeout: globalThis.setTimeout, performance: globalThis.performance }
	let now = 0
	let early = 1
	const clock = (value: unknown) => Object.defineProperty(globalThis, 'performance', { value, configurable: true })
	clock({ now: () => now })
	Object.assign(globalThis, {
		document: { visibilityState: 'visible', addEventListener() {} },
		setTimeout: (fire: () => void, ms: number) => {
			now += ms - early
			early = 0
			queueMicrotask(fire)
		},
	})
	try {
		homeSeen(app, {}).watch()
		await new Promise((done) => real.setTimeout(done, 0))
	} finally {
		Object.assign(globalThis, { setTimeout: real.setTimeout })
		Reflect.deleteProperty(globalThis, 'document')
		clock(real.performance)
	}

	assert.equal(sent.length, 1, 'the page reports the brief once')
	const taken = await json(server, '/api/seen', sent[0] ?? {})
	assert.equal(taken.written, true, 'the map wrote the brief as read')
})

test('a brief left open is reported as read for a part, and never for an arrow, whose quoted line is in a part the reader did not open', async () => {
	const imports = "import { save } from '../store/db.ts'"
	const { root } = buildRepository([
		{
			message: 'feat: start',
			files: { 'src/core/run.ts': `${imports}\nsave()\n`, 'src/store/db.ts': 'export function save() {}\n' },
		},
	])
	const named = await fileRecordStore(root, gitRepository(root)).append(
		[
			{
				kind: 'layout',
				within: [],
				at: 'HEAD',
				parts: ['core', 'store'].map((name) => ({ name, job: `Does the work of ${name}`, paths: [`src/${name}`] })),
				arrows: [
					{
						from: 'core',
						to: 'store',
						text: 'saves to',
						quotes: [{ path: 'src/core/run.ts', commit: 'HEAD', text: imports }],
					},
				],
			},
		],
		'project',
	)
	if (named.kind !== 'appended') assert.fail(named.problems.join(' '))
	const line = 'A run saves once.'
	const point = { line, more: `${line} More.`, long: `${line} Long. And longer.`, drawing: { kind: 'dot' } }
	const model = await scriptedModel([
		{
			tool: 'ken__show',
			args: {
				brief: {
					number: 1,
					line: 'Runs one piece of work.',
					points: [{ ...point, quotes: [{ path: 'src/core/run.ts', text: 'save()' }] }],
				},
			},
		},
		{ text: '' },
	])
	const server = await openKen(root, readerHome(), model.baseUrl)
	await ask(server, { lens: { kind: 'explain', within: [], part: 'core' } })

	const briefs = briefStore({
		read: async (url: string) => {
			const { status, text } = await call(server, url)
			return { ok: status === 200, status, body: JSON.parse(text) }
		},
	})
	const state = { brief: freshBrief() }
	const drawer = briefActions({ state, render() {}, briefs })
	const leftOpen = async (id: string) => {
		state.brief.id = id
		await new Promise<void>((here) => {
			if (briefs.get(id, here).kind !== 'reading') here()
		})
		return drawer.readPaths()
	}

	assert.equal(await leftOpen('arrow::1'), null, 'the arrow quotes a line of core, which the reader did not open')
	assert.deepEqual(await leftOpen('part::core'), ['src/core'], 'the part the reader opened')
})
