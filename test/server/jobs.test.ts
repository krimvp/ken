import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import path from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileRecordStore } from '../../src/record/index.ts'
import { gitRepository } from '../../src/repo/index.ts'
import type { KenServer } from '../../src/server/index.ts'
import { buildRepository } from '../fixtures/build-repository.ts'
import { ask, json, openKen, readerHome } from '../fixtures/ken-server.ts'
import { scriptedModel, type Turn, toolResults } from '../fixtures/scripted-model.ts'

const FILES = {
	'src/cli/main.ts': "import { run } from '../core/run.ts'\nrun()\n",
	'src/core/run.ts': 'export function run() {\n\treturn 1\n}\n',
}
const BACKGROUND = { KEN_BACKGROUND: 'on' }
// Built here, so each folder goes only after the server that reads it has closed.
const local = buildRepository([{ message: 'feat: run', files: FILES }])
const fresh = buildRepository([{ message: 'feat: start', files: FILES }])
const namedRepo = buildRepository([{ message: 'feat: start', files: FILES }])
const asking = buildRepository([{ message: 'feat: start', files: FILES }])
const busy = buildRepository([{ message: 'feat: start', files: FILES }])
const stopping = buildRepository([{ message: 'feat: start', files: FILES }])
const homes = [readerHome(), readerHome(), readerHome(), readerHome(), readerHome()]

type Job = {
	key: string
	title: string
	by: string
	state: { kind: string; skipped?: boolean }
	place: number | null
	reason: string | null
	retryIn: number | null
}

// GET /api/jobs as the page reads it: one list of jobs a line, a new line each time a job changes.
function jobLines(server: KenServer) {
	const lines: Job[][] = []
	const url = new URL('/api/jobs', server.url)
	const req = httpRequest(url, { headers: { origin: url.origin } })
	req.on('response', (res) => {
		let rest = ''
		res.on('data', (chunk) => {
			rest += chunk
			const whole = rest.split('\n')
			rest = whole.pop() ?? ''
			for (const line of whole) if (line.trim()) lines.push(JSON.parse(line).jobs)
		})
	})
	req.on('error', () => {})
	req.end()
	return { lines, close: () => req.destroy() }
}

async function until<T>(read: () => T | Promise<T>, done: (value: T) => boolean): Promise<T> {
	for (let tries = 0; tries < 400; tries += 1) {
		const value = await read()
		if (done(value)) return value
		await sleep(25)
	}
	throw new Error('gave up waiting')
}

const brief = (line: string, file: keyof typeof FILES, quoted: string, questions?: string[]): Turn => ({
	tool: 'ken__show',
	args: {
		brief: {
			number: 1,
			line,
			...(questions ? { questions } : {}),
			points: [
				{
					line,
					more: `${line} More.`,
					long: `${line} Long.`,
					drawing: { kind: 'dot' },
					quotes: [{ path: file, text: quoted }],
				},
			],
		},
	},
})

test('ken starts naming parts on first open, answers a question between turns, then keeps what it read', async (t) => {
	let now = 0
	t.mock.method(performance, 'now', () => now)
	const { root } = fresh
	let release = () => {}
	const held = new Promise<void>((resolve) => (release = resolve))
	const model = await scriptedModel([
		{ tool: 'ken__read_file', args: { path: 'src/core/run.ts' }, held },
		{ text: 'It returns one.' },
		{ text: 'I read the core.' },
	])
	const server = await openKen(root, homes[0] ?? '', model.baseUrl, BACKGROUND)
	const [first] = await until(
		async () => (await json(server, '/api/jobs', { looking: { brief: null, within: null } })).jobs as Job[],
		(jobs) => jobs[0]?.state.kind === 'running',
	)
	assert.deepEqual(
		[first?.key, first?.title, first?.by],
		['parts:', 'ken is naming the main parts of the project.', 'ken'],
	)
	await until(
		() => model.requests.length,
		(n) => n === 1,
	)
	assert.match(JSON.stringify(model.requests[0]?.messages), /Name the main parts of this project/)
	const answer = ask(server, { question: 'What does run do?' })
	const asked = await until(
		async () => (await json(server, '/api/jobs', { looking: { brief: null, within: null } })).jobs as Job[],
		(jobs) => jobs.some((job) => job.by === 'reader'),
	)
	now += 2450
	release()
	assert.deepEqual(
		asked.map((job) => [job.key.replace(/^ask:.*/, 'ask'), job.state.kind]),
		[
			['parts:', 'running'],
			['ask', 'waiting'],
		],
		'the reader waits for the current model call',
	)
	const lines = await answer
	assert.match(JSON.stringify(lines), /It returns one\./)
	assert.equal(lines.find((line) => line.kind === 'usage')?.firstAnswerMs, 2450, 'the wait includes time in the queue')
	const saved = await json(server, `/api/questions/${lines.at(-1).view.entry.id}`)
	assert.equal(saved.entry.usage.firstAnswerMs, 2450)
	await until(
		() => model.requests.length,
		(n) => n === 3,
	)
	assert.match(toolResults(model.requests[2])[0] ?? '', /return 1/)
})

test("ken explains each part by itself in tour order; a part the reader presses stops ken's run, goes first, and ken's run comes back after", async () => {
	const { root } = namedRepo
	const record = fileRecordStore(root, gitRepository(root))
	const named = await record.append(
		[
			{
				kind: 'layout',
				within: [],
				at: 'HEAD',
				parts: [
					{ name: 'Core', job: 'Runs the work', paths: ['src/core'] },
					{ name: 'Command', job: 'The command a person types', paths: ['src/cli'] },
				],
				arrows: [
					{
						from: 'Command',
						to: 'Core',
						text: 'runs',
						quotes: [{ path: 'src/cli/main.ts', commit: 'HEAD', text: "import { run } from '../core/run.ts'" }],
					},
				],
			},
		],
		'project',
	)
	if (named.kind !== 'appended') assert.fail(named.problems.join(' '))
	const model = await scriptedModel([
		{ hang: () => {} },
		brief('Starts a run when a person types the command.', 'src/cli/main.ts', 'run()'),
		brief('Runs the work and gives back one.', 'src/core/run.ts', '\treturn 1'),
	])
	const server = await openKen(root, homes[1] ?? '', model.baseUrl, BACKGROUND)
	const stream = jobLines(server)
	await until(
		() => model.requests.length,
		(n) => n === 1,
	)
	const before = stream.lines.at(-1) ?? []
	assert.deepEqual(
		before.map((job) => [job.key, job.state.kind, job.place]),
		[
			['explain:part::Core', 'running', null],
			['explain:part::Command', 'waiting', 1],
		],
		'ken took the parts in tour order, one at a time',
	)

	const looking = await json(server, '/api/jobs', { looking: { brief: 'part::Command', within: [] } })
	assert.deepEqual(
		looking.jobs.map((job: Job & { rank: number }) => [job.key, job.rank]),
		[
			['explain:part::Core', 4],
			['explain:part::Command', 2],
		],
		'the part whose brief the reader opened is nearer than the rest of the level behind the drawer',
	)

	const pressed = await ask(server, { lens: { kind: 'explain', within: [], part: 'Command' } })
	assert.match(pressed.find((line) => line.kind === 'asked').question, /^Explain Command, a part of this project/)
	assert.equal(pressed.at(-1).kind, 'saved')
	assert.match(JSON.stringify(model.requests[1]?.messages), /Explain Command/, "the reader's part went next")

	const done = await until(
		() => stream.lines.at(-1) ?? [],
		(jobs) => jobs.length === 2 && jobs.every((job) => job.state.kind === 'done'),
	)
	stream.close()
	assert.deepEqual(
		done.map((job) => [job.key, job.by]),
		[
			['explain:part::Core', 'ken'],
			['explain:part::Command', 'reader'],
		],
	)
	assert.match(JSON.stringify(model.requests[2]?.messages), /Explain Core/, "ken's run of Core came back")
	const states = stream.lines.map((jobs) => jobs.find((job) => job.key === 'explain:part::Core')?.state.kind)
	const changes = states.filter((state, at) => state !== states[at - 1])
	assert.deepEqual(changes, ['running', 'waiting', 'running', 'done'], 'the stream showed each change of the job')
	const rows = (await json(server, '/api/questions')).questions
	assert.deepEqual(
		rows.map((row: { question: string; outcome: string }) => [row.question.split('\n')[0], row.outcome]),
		[
			['Explain Command, a part of this project', 'answered'],
			['Explain Core, a part of this project', 'answered'],
		],
		'the run that gave way left nothing in the history',
	)
	assert.deepEqual(
		rows.map((row: { background?: true }) => Boolean(row.background)),
		[false, true],
	)
	const [requested, unattended] = await Promise.all(
		rows.map((row: { id: string }) => json(server, `/api/questions/${row.id}`)),
	)
	assert.equal(requested.entry.background, undefined)
	assert.equal(unattended.entry.background, true)
	assert.equal((await json(server, '/api/brief?concept=part%3A%3ACore')).line, 'Runs the work and gives back one.')
})

test('ken answers ahead only the first two questions of the parts the reader opened, in all, and answering one brings in no other', async () => {
	const { root } = asking
	const record = fileRecordStore(root, gitRepository(root))
	const parts = [
		{ name: 'Core', job: 'Runs the work', paths: ['src/core'] },
		{ name: 'Command', job: 'The command a person types', paths: ['src/cli'] },
	]
	const named = await record.append([{ kind: 'layout', within: [], at: 'HEAD', parts, arrows: [] }], 'project')
	if (named.kind !== 'appended') assert.fail(named.problems.join(' '))
	const asked = ['What does run give back?', 'Who calls run?', 'Why does run give back one?']
	const home = homes[2] ?? ''
	const first = await scriptedModel([
		brief('Runs the work.', 'src/core/run.ts', 'export function run() {', asked),
		brief('Starts a run when a person types the command.', 'src/cli/main.ts', 'run()', ['What starts main?']),
	])
	const before = await openKen(root, home, first.baseUrl)
	for (const part of ['Core', 'Command']) await ask(before, { lens: { kind: 'explain', within: [], part } })
	for (const paths of [['src/core'], ['src/cli']]) await json(before, '/api/seen', { did: 'opened', paths })
	const model = await scriptedModel([brief('Run gives back one.', 'src/core/run.ts', '\treturn 1'), { hang: () => {} }])
	const server = await openKen(root, home, model.baseUrl, BACKGROUND)
	const answers = async () =>
		((await json(server, '/api/jobs', { looking: { brief: null, within: null } })).jobs as Job[]).filter((job) =>
			job.key.startsWith('answer:'),
		)
	const after = await until(answers, (jobs) => jobs[0]?.title.includes(asked[1] ?? '') === true)
	assert.deepEqual(
		after.map((job) => [job.title, job.state.kind]),
		[
			[`ken is preparing an answer: ${asked[1]}`, 'running'],
			[`ken is preparing an answer: ${asked[0]}`, 'done'],
		],
		"with the first answered, neither Core's third question nor Command's joins the line",
	)
	await server.close()
	const file = 'src/core/run.ts'
	writeFileSync(path.join(root, file), FILES[file].replace('return 1', 'return 2'))
	execFileSync('git', ['-c', 'commit.gpgsign=false', 'commit', '-qm', 'return two', '--', file], { cwd: root })
	const refresh = await scriptedModel([brief('Run gives back two.', file, '\treturn 2'), { hang: () => {} }])
	const later = await openKen(root, home, refresh.baseUrl, BACKGROUND)
	const stream = jobLines(later)
	const finished = await until(
		() => stream.lines.at(-1)?.find((job) => job.state.kind === 'done'),
		(job) => job !== undefined,
	)
	stream.close()
	assert.equal(finished?.title, `ken is preparing an answer: ${asked[0]}`)
	const [question] = (await json(later, '/api/brief?concept=part%3A%3ACore')).questions
	const answer = await json(later, `/api/brief?concept=${encodeURIComponent(question.id)}`)
	assert.equal(answer.points[0].quotes[0].text, '\treturn 2', "the queue refreshed the answer's own changed quote")
})

test("a brief the model endpoint refused says the endpoint's reason, stays out of the reader's list, and waits to be tried again while the next part goes on", async () => {
	const { root } = busy
	const record = fileRecordStore(root, gitRepository(root))
	const parts = [
		{ name: 'Core', job: 'Runs the work', paths: ['src/core'] },
		{ name: 'Command', job: 'The command a person types', paths: ['src/cli'] },
	]
	const named = await record.append([{ kind: 'layout', within: [], at: 'HEAD', parts, arrows: [] }], 'project')
	if (named.kind !== 'appended') assert.fail(named.problems.join(' '))
	const said = 'the usage limit of this session is reached'
	const model = await scriptedModel([
		{ status: 429, body: JSON.stringify({ error: { message: said } }) },
		{ hang: () => {} },
	])
	const server = await openKen(root, homes[3] ?? '', model.baseUrl, BACKGROUND)
	const { jobs, left } = await until(
		async () =>
			(await json(server, '/api/jobs', { looking: { brief: null, within: null } })) as {
				jobs: Job[]
				left: { jobs: number; seconds: number | null }
			},
		({ jobs }) => jobs.some((job) => job.key === 'explain:part::Command' && job.state.kind === 'running'),
	)
	assert.equal(left.jobs, 1, 'what is left is the run going on, not the job that waits to be tried again')
	const core = jobs.find((job) => job.key === 'explain:part::Core')
	assert.equal(core?.state.kind, 'failed')
	assert.ok(core?.reason?.includes(said), `the reason is ${core?.reason}`)
	assert.ok((core?.retryIn ?? 0) > 25, `tried again in ${core?.retryIn} s`)
	assert.deepEqual((await json(server, '/api/questions')).questions, [], "ken's failed run is not in the reader's list")
})

test('a run ken started that the reader stopped goes back in line when they press Start again', async () => {
	const { root } = stopping
	const record = fileRecordStore(root, gitRepository(root))
	const parts = [
		{ name: 'Core', job: 'Runs the work', paths: ['src/core'] },
		{ name: 'Command', job: 'The command a person types', paths: ['src/cli'] },
	]
	const named = await record.append([{ kind: 'layout', within: [], at: 'HEAD', parts, arrows: [] }], 'project')
	if (named.kind !== 'appended') assert.fail(named.problems.join(' '))
	const model = await scriptedModel([{ hang: () => {} }, { hang: () => {} }])
	const server = await openKen(root, homes[4] ?? '', model.baseUrl, BACKGROUND)
	const looking = { looking: { brief: null, within: null } }
	const core = async (send: object = looking) =>
		((await json(server, '/api/jobs', send)).jobs as Job[]).find((job) => job.key === 'explain:part::Core')
	await until(core, (job) => job?.state.kind === 'running')
	await json(server, '/api/jobs', { stop: 'explain:part::Core' })
	const stopped = await until(core, (job) => job?.state.kind === 'failed')
	assert.equal(stopped?.reason, 'You stopped it.')
	const again = await core({ again: 'explain:part::Core' })
	assert.equal(again?.state.kind, 'waiting', 'Start again put it back in line')
	await server.close()
})

test('a saved definition needs no free model slot', { timeout: 5000 }, async () => {
	const { root, hashes } = local
	const record = fileRecordStore(root, gitRepository(root))
	const quotes = [{ path: 'src/core/run.ts', commit: hashes[0] ?? '', text: '\treturn 1' }]
	const added = await record.append([{ kind: 'topic', name: 'Core', quotes }], 'project')
	assert.ok(added.kind === 'appended' && added.entries[0])
	const text = 'Core returns one.'
	const note = await record.append([{ kind: 'note', topic: added.entries[0].entry.id, text }], 'project')
	assert.equal(note.kind, 'appended')
	const model = await scriptedModel([{ hang: () => {} }])
	const server = await openKen(root, readerHome(), model.baseUrl, BACKGROUND)
	await until(
		() => model.requests.length,
		(n) => n === 1,
	)
	const lines = await ask(server, { question: 'What is Core?' })
	assert.equal(lines.at(-1)?.view.entry.reply.items[0].card.claim.text, text)
	assert.equal(model.requests.length, 1)
	await server.close()
})
