import assert from 'node:assert/strict'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'
import { type ChatEvent, startChat } from '../../src/agent/index.ts'
import { buildRepository, OWNER } from '../fixtures/build-repository.ts'
import { cardsIn, replyIn, sentBackIn } from '../fixtures/chat-events.ts'
import { reply, scriptedModel, type Turn, toolResults, USAGE_PER_REPLY } from '../fixtures/scripted-model.ts'

const RETRY = 'export function retry(times: number) {\n\tfor (let i = 0; i < times; i++) {\n\t\tattempt()\n'
const { root, hashes } = buildRepository([
	{ message: 'feat: start', files: { 'src/retry.ts': `${RETRY}\t}\n}\n`, 'README.md': '# demo\n' } },
	{
		message: 'feat: wait between attempts',
		files: {
			'src/retry.ts': `${RETRY}\t\tsleep(100)\n\t}\n}\n`,
			'README.md': '# demo\n\nRetries wait 100 ms.\n',
		},
	},
])
const [base = '', head = ''] = hashes
const KEY_ENV = 'KEN_TEST_MODEL_KEY'
process.env[KEY_ENV] = 'scripted-model-key'

const TRUE_QUOTE = { path: 'src/retry.ts', commit: 'HEAD', text: '\t\tsleep(100)' }
// Wrong indentation is the miss real models make most: the file indents with two tabs.
const FALSE_QUOTE = { path: 'src/retry.ts', commit: 'HEAD', text: '    sleep(100)' }
const claim = (quote: typeof TRUE_QUOTE, label = 'inferred') => ({
	text: 'The loop sleeps after each attempt.',
	label,
	quotes: [quote],
})

async function ask(script: Turn[], directory = path.join(root, 'src'), env: Record<string, string | undefined> = {}) {
	const model = await scriptedModel(script)
	const started = await startChat({
		directory,
		model: { model: 'scripted', baseUrl: model.baseUrl, apiKeyEnv: KEY_ENV },
		env,
	})
	if (started.kind !== 'ok') throw new Error(started.message)
	const events: ChatEvent[] = []
	for await (const event of started.chat.ask('What did the last commit do?')) events.push(event)
	await started.chat.close()
	return { events, requests: model.requests }
}

test("a plain question gets the model's own words as the reply, and what it wrote while it read is a step", async () => {
	const { events } = await ask([
		{ tool: 'ken__read_file', args: { path: 'src/retry.ts' }, text: 'Let me read the retry loop.' },
		{ text: 'Each retry now waits 100 ms before the next attempt.' },
	])

	assert.deepEqual(replyIn(events).items, [
		{ kind: 'words', text: 'Each retry now waits 100 ms before the next attempt.' },
	])
	assert.deepEqual(
		events.flatMap((event) => (event.kind === 'step' ? [event.step] : [])),
		[{ kind: 'text', text: 'Let me read the retry loop.' }],
	)
	assert.deepEqual(events.at(-1), { kind: 'done', outcome: 'answered' })
	const usage = events.find((event) => event.kind === 'usage')
	assert.equal(usage?.kind === 'usage' && usage.inputTokens, 2 * USAGE_PER_REPLY.prompt_tokens)
})

test('a request the model endpoint refuses ends with what the endpoint said, on one line a terminal prints as it is, cut short and with the key hidden', async () => {
	const key = process.env[KEY_ENV] ?? ''
	const limit = 'you have reached your session usage limit, upgrade for higher limits'
	const refusals: [number, string, string][] = [
		[429, JSON.stringify({ error: { message: `${limit.replace(', ', ',\n')} (key ${key})` } }), limit],
		[404, 'model "scripted" not found', 'model "scripted" not found'],
		[502, `<html>${'gateway '.repeat(1000)}</html>`, '<html>gateway gateway'],
		[429, '\u001b]0;a new window title\u0007slow down\u001b[2J', 'slow down'],
	]
	for (const [status, body, said] of refusals) {
		const { events } = await ask([{ status, body }], root, { [KEY_ENV]: key })
		const ending = events.at(-1)
		if (ending?.kind !== 'error') assert.fail(`${status} ended as ${JSON.stringify(ending)}`)
		assert.equal(ending.model, true, 'a refusal is a model error, so ken may try its own run again')
		assert.ok(ending.message.includes(said), `${status}: ${ending.message}`)
		assert.ok(ending.message.includes(String(status)), `${status}: ${ending.message}`)
		assert.doesNotMatch(ending.message, /\p{Cc}/u, 'one line, with no character a terminal acts on')
		assert.ok(!ending.message.includes(key), 'the key the endpoint echoed is hidden')
		assert.ok(ending.message.length < 500, `${ending.message.length} characters`)
		assert.doesNotMatch(ending.message, /busy/, 'ken does not call a refusal busy when the endpoint did not')
	}
})

test('an error the endpoint sends inside an answer it started is shown on one line a terminal prints as it is', async () => {
	const inStream = `data: ${JSON.stringify({ error: { message: 'upstream\u001b]0;a new window title\u0007 failed\nbadly' } })}\n\n`
	const { events } = await ask([{ status: 200, body: inStream }], root)
	const ending = events.at(-1)
	if (ending?.kind !== 'error') assert.fail(`ended as ${JSON.stringify(ending)}`)
	assert.match(ending.message, /upstream/, ending.message)
	assert.doesNotMatch(ending.message, /\p{Cc}/u, 'no character a terminal acts on')
	assert.doesNotMatch(ending.message, /could not reach/, 'the endpoint answered, so ken reached it')
})

test('a model that cannot be reached is named by its address, without the user name and password in it', async () => {
	// Nothing listens on port 9, so the connection is refused at once.
	const nowhere = 'http://127.0.0.1:9/v1'
	const started = await startChat({
		directory: root,
		model: { model: 'scripted', baseUrl: nowhere.replace('//', '//bob:hunter2secretpw@'), apiKeyEnv: KEY_ENV },
		env: {},
	})
	if (started.kind !== 'ok') throw new Error(started.message)
	const events: ChatEvent[] = []
	for await (const event of started.chat.ask('What did the last commit do?')) events.push(event)
	await started.chat.close()
	const ending = events.at(-1)
	assert.ok(ending?.kind === 'error' && ending.message.includes(nowhere), JSON.stringify(ending))
	assert.doesNotMatch(ending.message, /bob|hunter2secretpw/, 'the sentence goes into the history and onto the page')
})

test('the line the reader sees for a lookup that failed does not read as one that worked', async () => {
	const { events } = await ask([
		{ tool: 'ken__resolve_ref', args: { ref: 'HEAD' } },
		{ tool: 'ken__resolve_ref', args: { ref: 'working-tree' } },
		{ tool: 'ken__read_file', args: { path: 'src/retry.ts' } },
		{ tool: 'ken__read_file', args: { path: 'src/gone.ts' } },
		{ text: 'Done.' },
	])
	assert.deepEqual(
		events.flatMap((event) => (event.kind === 'tool' ? [event.step] : [])),
		[
			'Found which commit `HEAD` is',
			'Could not find which commit `working-tree` is',
			'Read `src/retry.ts`',
			'Could not read `src/gone.ts`',
		],
	)
})

test('a question in the terminal, which has no server memory, is told only of the memory tools it has', async () => {
	const { requests } = await ask([{ text: 'Done.' }])
	const sent = requests[0]?.tools.map((tool) => tool.function.name) ?? []
	const told = JSON.stringify(requests[0]?.messages.filter((message) => message.role === 'system'))
	assert.ok(sent.includes('ken__memory_known') && sent.includes('ken__memory_search'), sent.join(' '))
	for (const name of ['memory_known', 'memory_level', 'memory_quoted_in', 'memory_search']) {
		assert.equal(told.includes(name), sent.includes(`ken__${name}`), name)
	}
})

test('a complete answer with a checked claim needs no closing request', async () => {
	const { events, requests } = await ask([
		{ tool: 'ken__show', text: 'It waits.', args: { final: true, claims: [claim(TRUE_QUOTE)] } },
		{ text: 'An extra turn.' },
	])
	assert.equal(requests.length, 1)
	assert.deepEqual(
		replyIn(events).items.map((item) => item.kind),
		['words', 'card'],
	)
	assert.deepEqual(events.at(-1), { kind: 'done', outcome: 'answered' })
})

test('a show call with a good card, a false quote and a label the quotes do not allow shows the good card after the words, and sends back only the bad two, each with its problem', async () => {
	const { events, requests } = await ask(
		reply('Each retry now waits before the next attempt.', {
			final: true,
			scope: { base, head: 'HEAD' },
			claims: [claim(TRUE_QUOTE, 'found-by-search'), claim(FALSE_QUOTE), claim(TRUE_QUOTE, 'recorded')],
		}),
	)

	assert.deepEqual(
		replyIn(events).items.map((item) => (item.kind === 'card' ? item.card.kind : item.text)),
		['Each retry now waits before the next attempt.', 'claim'],
	)
	const [shown] = cardsIn(events)
	assert.deepEqual(shown?.kind === 'claim' && shown.claim, {
		text: 'The loop sleeps after each attempt.',
		label: 'found-by-search',
		quotes: [{ path: 'src/retry.ts', commit: head, startLine: 4, endLine: 4, text: '\t\tsleep(100)' }],
	})
	assert.deepEqual(
		sentBackIn(events).map((step) => step.what),
		['Claim 2', 'Claim 3'],
	)
	const toModel = toolResults(requests[1])[0] ?? ''
	assert.match(toModel, /Claim 2 sent back/)
	assert.ok(toModel.includes(JSON.stringify('\t\tsleep(100)')), `the model is shown the line with its tabs: ${toModel}`)
	assert.match(toModel, /Claim 3 sent back/)
	assert.deepEqual(events.at(-1), { kind: 'done', outcome: 'answered' })
	const named = events.findIndex((event) => event.kind === 'change')
	const said = events.findIndex((event) => event.kind === 'item')
	assert.ok(named >= 0 && named < said, 'the page learns the change before the first part of the reply')
	const live = events[named]
	assert.deepEqual(live?.kind === 'change' && [live.base, live.head, live.commits.map((commit) => commit.subject)], [
		base,
		head,
		['feat: wait between attempts'],
	])

	const { change } = replyIn(events)
	assert.deepEqual(change, {
		base,
		head,
		commits: [
			{
				hash: head,
				parents: [base],
				author: OWNER.name,
				email: OWNER.email,
				date: '2026-01-02T00:00:00.000Z',
				subject: 'feat: wait between attempts',
				coAuthors: [],
				paths: ['README.md', 'src/retry.ts'],
			},
		],
		covered: [
			{
				path: 'src/retry.ts',
				oldPath: 'src/retry.ts',
				hunk: { oldStart: 3, oldLength: 0, newStart: 4, newLength: 1, lines: ['+\t\tsleep(100)'] },
			},
		],
		uncovered: [
			{
				path: 'README.md',
				oldPath: 'README.md',
				hunk: { oldStart: 1, oldLength: 0, newStart: 2, newLength: 2, lines: ['+', '+Retries wait 100 ms.'] },
			},
		],
		binary: [],
		messages: { quoted: [], unquoted: [head] },
		usedElsewhere: { followed: [], notFollowed: [] },
		stepHunks: [],
	})
})

test('after six cards sent back, show checks nothing more and says so, and the words still reach the reader', async () => {
	const bad = Array.from({ length: 7 }, () => claim(FALSE_QUOTE))
	const { events, requests } = await ask([
		{ tool: 'ken__show', args: { claims: bad } },
		{ tool: 'ken__show', args: { claims: [claim(TRUE_QUOTE)] } },
		{ text: 'The loop sleeps after each attempt, but I could not quote it.' },
	])

	assert.equal(sentBackIn(events).length, 6)
	assert.match(toolResults(requests[1])[0] ?? '', /Claim 7 was not checked\. ken has sent back 6 cards/)
	assert.match(toolResults(requests[2]).at(-1) ?? '', /checks no more/)
	assert.deepEqual(replyIn(events).items, [
		{ kind: 'words', text: 'The loop sleeps after each attempt, but I could not quote it.' },
	])
})

test('the words of a turn that shows a card again after one was sent back are a step, unless no later turn writes', async () => {
	const firstTry: Turn = { tool: 'ken__show', text: 'Each retry now waits.', args: { claims: [claim(FALSE_QUOTE)] } }
	const again: Turn = { tool: 'ken__show', text: 'Sending it again with tabs.', args: { claims: [claim(TRUE_QUOTE)] } }
	const said = (events: ChatEvent[]) =>
		replyIn(events).items.map((item) => (item.kind === 'card' ? item.card.kind : item.text))

	const closed = await ask([firstTry, again, { text: 'The wait is 100 ms.' }])
	assert.deepEqual(said(closed.events), ['Each retry now waits.', 'claim', 'The wait is 100 ms.'])
	assert.ok(
		closed.events.some(
			(event) =>
				event.kind === 'step' && event.step.kind === 'text' && event.step.text === 'Sending it again with tabs.',
		),
		'the retry words are in the steps',
	)

	const last = await ask([firstTry, { ...again, text: 'The loop sleeps 100 ms after each attempt.' }, { text: '' }])
	assert.deepEqual(said(last.events), ['Each retry now waits.', 'The loop sleeps 100 ms after each attempt.', 'claim'])
})

test('a ref or path that starts with "-" or leaves the repository is refused and never reaches git', async () => {
	const outside = path.join(path.dirname(root), `ken-outside-${path.basename(root)}.txt`)
	writeFileSync(outside, 'outside secret\n')
	after(() => rmSync(outside, { force: true }))
	const written = path.join(root, 'written-by-git.txt')
	const option = `--output=${written}`
	const calls: Turn[] = [
		{ tool: 'ken__read_file', args: { path: `../${path.basename(outside)}` } },
		{ tool: 'ken__read_file', args: { path: '-p' } },
		{ tool: 'ken__read_file', args: { path: 'src/retry.ts', commit: option } },
		{ tool: 'ken__list_files', args: { under: '..' } },
		{ tool: 'ken__search', args: { pattern: 'secret', commit: option } },
		{ tool: 'ken__search', args: { pattern: 'secret', under: '../' } },
		{ tool: 'ken__log', args: { base: option, head: 'HEAD' } },
		{ tool: 'ken__log', args: { head: option } },
		{ tool: 'ken__log', args: { base: option } },
		{ tool: 'ken__diff', args: { base: 'HEAD~1', head: option } },
		{ tool: 'ken__diff', args: { base: 'HEAD~1', head: 'HEAD', path: '-R' } },
		{ tool: 'ken__blame', args: { path: outside, start: 1, end: 1 } },
		{ tool: 'ken__resolve_ref', args: { ref: option } },
	]
	const { requests } = await ask([...calls, { text: 'Nothing to read.' }])

	const results = toolResults(requests.at(-1))
	assert.equal(results.length, calls.length)
	for (const [index, result] of results.entries()) {
		assert.match(result, /^Refused/, `call ${index + 1} is refused: ${result}`)
		assert.ok(!result.includes('outside secret'), `call ${index + 1} shows nothing from outside the repository`)
	}
	assert.equal(existsSync(written), false, 'git never ran with an option the model wrote')
})

test('a reply about a branch that is behind main covers only the hunks the branch changed', async () => {
	const branch = buildRepository([
		{ message: 'feat: start', files: { 'a.ts': 'one\n', 'b.ts': 'two\n' } },
		{ message: 'feat: the branch adds a line', files: { 'a.ts': 'one\nbranch\n' } },
		{ message: 'feat: main moves on', parent: 0, files: { 'b.ts': 'two\nmain\n' } },
	])
	const [start = '', branchTip = '', mainTip = ''] = branch.hashes
	const { events } = await ask(
		reply('The branch adds one line to a.ts.', {
			scope: { base: mainTip, head: branchTip },
			claims: [
				{
					text: 'a.ts gains a line.',
					label: 'inferred',
					quotes: [{ path: 'a.ts', commit: branchTip, text: 'branch' }],
				},
			],
		}),
		branch.root,
	)

	const { change } = replyIn(events)
	assert.equal(change?.base, start, 'the change starts where the branch split from main')
	assert.deepEqual(
		[...(change?.covered ?? []), ...(change?.uncovered ?? [])].map((hunk) => hunk.path),
		['a.ts'],
	)
})

test('a stop pressed while the reply is being saved still ends the question, and the chat takes the next one', {
	timeout: 20_000,
}, async () => {
	// Two hundred changed files make saving the reply slow enough for the stop to land while it runs.
	const files: Record<string, string> = { 'src/retry.ts': `${RETRY}\t\tsleep(100)\n\t}\n}\n` }
	for (let at = 0; at < 200; at++) files[`src/use-${at}.ts`] = `export const wait${at} = retry(${at})\n`
	const big = buildRepository([
		{ message: 'feat: start', files: { 'src/retry.ts': `${RETRY}\t}\n}\n` } },
		{ message: 'feat: wait, and use retry everywhere', files },
	])
	const [from = '', to = ''] = big.hashes
	const sleep = { path: 'src/retry.ts', commit: to, text: '\t\tsleep(100)' }
	const model = await scriptedModel([
		{ tool: 'ken__show', args: { scope: { base: from, head: to }, claims: [claim(sleep)] } },
		{ text: 'Retries wait.' },
		{ text: 'Still here.' },
	])
	const started = await startChat({
		directory: big.root,
		model: { model: 'scripted', baseUrl: model.baseUrl, apiKeyEnv: KEY_ENV },
		env: {},
	})
	if (started.kind !== 'ok') throw new Error(started.message)
	const stop = new AbortController()
	const stopped: ChatEvent[] = []
	for await (const event of started.chat.ask('What did the last commit do?', stop.signal)) {
		stopped.push(event)
		// The words end the talk. The reply is saved in the tasks that follow, so the stop lands while it is saved.
		if (event.kind === 'item' && event.item.kind === 'words') setTimeout(() => stop.abort(), 0)
	}
	const next: ChatEvent[] = []
	for await (const event of started.chat.ask('Are you there?')) next.push(event)
	await started.chat.close()

	assert.ok(
		['done', 'error'].includes(stopped.at(-1)?.kind ?? ''),
		`the stopped question ends: ${stopped.map((e) => e.kind)}`,
	)
	assert.deepEqual(replyIn(next).items, [{ kind: 'words', text: 'Still here.' }])
})
