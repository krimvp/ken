import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type Asking, type ChatEvent, readModelConfig, startChat } from '../../src/agent/index.ts'
import { buildRepository } from '../fixtures/build-repository.ts'
import { scriptedModel } from '../fixtures/scripted-model.ts'

const { root } = buildRepository([{ message: 'feat: start', files: { 'src/main.ts': 'export const limit = 3\n' } }])
const KEY_ENV = 'KEN_TEST_MODEL_KEY'
process.env[KEY_ENV] = 'scripted-model-key'

function settingsFor(baseUrl: string) {
	return {
		KEN_BASE_URL: baseUrl,
		KEN_API_KEY_ENV: KEY_ENV,
		[KEY_ENV]: process.env[KEY_ENV],
		KEN_MODEL: 'main',
		KEN_FAST_MODEL: ' fast ',
	}
}

async function open(baseUrl: string) {
	const env = settingsFor(baseUrl)
	const settings = readModelConfig({}, env)
	assert.equal(settings.kind, 'ok')
	const started = await startChat({ directory: root, model: settings.config, env })
	assert.equal(started.kind, 'ok')
	return started.chat
}

test('a model or provider flag keeps an environment fast model out of that run', () => {
	const env = settingsFor('https://example.com/v1')
	for (const flags of [{ model: 'pinned' }, { baseUrl: 'https://other.example.com/v1' }, { apiKeyEnv: KEY_ENV }]) {
		const settings = readModelConfig(flags, env)
		assert.equal(settings.kind, 'ok')
		assert.equal(settings.config.fastModel, undefined)
	}
})

test('only simple questions go to the fast model, without an extra model call to choose it', async () => {
	const cases: [string, string, Asking?][] = [
		['Hello!', 'fast'],
		['What is a cache?', 'fast'],
		['Explain dependency injection.', 'fast'],
		['What does API mean?', 'fast'],
		[
			'Say that more simply.',
			'fast',
			{ kind: 'question', after: { id: 'one', thread: 'first', opening: 'A cache stores data.' } },
		],
		['Explain caching and indexing.', 'main'],
		['Why did the cache fail?', 'main'],
		['What is causing timeouts?', 'main'],
		['Explain the production outage.', 'main'],
		['Explain the risks.', 'main'],
		['What changed?', 'main'],
		['Explain src/main.ts:1', 'main'],
		[
			'What is a cache?',
			'main',
			{ kind: 'question', focus: { path: 'src/main.ts', commit: 'HEAD', start: 1, end: 1 } },
		],
		['Explain caching.', 'main', { kind: 'note' }],
	]
	const model = await scriptedModel(cases.map(() => ({ text: 'A cache stores data.' })))
	const chat = await open(model.baseUrl)
	try {
		for (const [question, expected, as] of cases) {
			const before = model.requests.length
			for await (const event of chat.ask(question, undefined, as)) assert.notEqual(event.kind, 'error')
			assert.deepEqual(
				model.requests.slice(before).map((request) => request.model),
				[expected],
				question,
			)
		}
	} finally {
		await chat.close()
	}
})

test('the main model answers when the endpoint cannot find the fast model', async () => {
	const model = await scriptedModel([{ status: 404 }, { text: 'A cache stores data.' }])
	const chat = await open(model.baseUrl)
	const events: ChatEvent[] = []
	try {
		for await (const event of chat.ask('What is a cache?')) events.push(event)
	} finally {
		await chat.close()
	}
	assert.deepEqual(
		model.requests.map((request) => request.model),
		['fast', 'main'],
	)
	assert.deepEqual(events.at(-1), { kind: 'done', outcome: 'answered' })
	assert.equal(
		events.some((event) => event.kind === 'error'),
		false,
	)
})

test('a later model failure does not repeat completed tool calls on the main model', async () => {
	const model = await scriptedModel([
		{ tool: 'ken__read_file', args: { path: 'src/main.ts' } },
		{ status: 404 },
		{ text: 'Repeated the work.' },
	])
	const chat = await open(model.baseUrl)
	const events: ChatEvent[] = []
	try {
		for await (const event of chat.ask('What is a cache?')) events.push(event)
	} finally {
		await chat.close()
	}
	assert.deepEqual(
		model.requests.map((request) => request.model),
		['fast', 'fast'],
	)
	assert.equal(events.at(-1)?.kind, 'error')
})
