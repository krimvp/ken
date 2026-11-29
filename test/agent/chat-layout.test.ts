import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type ChatEvent, startChat } from '../../src/agent/index.ts'
import { buildRepository } from '../fixtures/build-repository.ts'
import { cardsIn, replyIn, sentBackIn } from '../fixtures/chat-events.ts'
import { type ChatRequest, scriptedModel, type Turn } from '../fixtures/scripted-model.ts'

const { root } = buildRepository([
	{
		message: 'feat: start',
		files: {
			'src/server/serve.ts': "import { answer } from '../agent/answer.ts'\nexport const port = 80\n",
			'src/server/routes.ts': 'export const routes = []\n',
			'src/agent/answer.ts': 'export function answer() {}\n',
		},
	},
])
const KEY_ENV = 'KEN_TEST_MODEL_KEY'
process.env[KEY_ENV] = 'scripted-model-key'

const IMPORT = { path: 'src/server/serve.ts', commit: 'HEAD', text: "import { answer } from '../agent/answer.ts'" }
const PORT = { path: 'src/server/serve.ts', commit: 'HEAD', text: 'export const port = 80' }

function layout(quote: { path: string; commit?: string; text: string }) {
	return {
		within: [],
		about: 'A page server that asks a chat engine for its answers.',
		parts: [
			{ name: 'Server', job: 'serves the page', paths: ['src/server'] },
			{ name: 'Chat engine', job: 'answers questions', paths: ['src/agent'] },
		],
		arrows: [{ from: 'Server', to: 'Chat engine', text: 'asks', quotes: [quote] }],
	}
}

async function ask(script: Turn[]) {
	const model = await scriptedModel(script)
	const started = await startChat({
		directory: root,
		model: { model: 'scripted', baseUrl: model.baseUrl, apiKeyEnv: KEY_ENV },
		env: {},
	})
	if (started.kind !== 'ok') throw new Error(started.message)
	const events: ChatEvent[] = []
	for await (const event of started.chat.ask('What are the main parts?')) events.push(event)
	await started.chat.close()
	return { events, requests: model.requests }
}

function firstPrompt(request: ChatRequest | undefined): string {
	return JSON.stringify(request?.messages.filter((message) => message.role === 'user') ?? [])
}

test("a layout whose arrow quotes a line that does not name its target shows its parts without that arrow; sent again with the arrow fixed, its quote read at the layout's commit, it takes the first one's place, and the next question starts from its part names", async () => {
	const claim = { text: 'The server listens on port 80.', label: 'inferred', quotes: [PORT] }
	const first = await ask([
		{ tool: 'ken__show', text: 'There are two parts.', args: { claims: [claim], layout: layout(PORT) } },
		{ tool: 'ken__show', args: { layout: layout({ path: IMPORT.path, text: IMPORT.text }) } },
		{ text: '' },
	])

	assert.deepEqual(
		sentBackIn(first.events).map((each) => [
			each.what,
			/names no folder or file of Chat engine/.test(each.problems.join(' ')),
		]),
		[['An arrow of the layout', true]],
	)
	const reply = replyIn(first.events)
	assert.ok(reply.items.some((item) => item.kind === 'words' && item.text.includes('There are two parts.')))
	assert.deepEqual(
		cardsIn(first.events).map((card) => [card.kind, card.kind === 'layout' ? card.layout.arrows.length : null]),
		[
			['claim', null],
			['layout', 1],
		],
	)
	assert.deepEqual(
		reply.recorded.map((entry) => entry.kind),
		['layout'],
	)

	const second = await ask([{ text: 'Two parts.' }])
	const prompt = firstPrompt(second.requests[0])
	for (const line of ['Server (src/server): serves the page', 'Chat engine (src/agent): answers questions']) {
		assert.ok(prompt.includes(line), `the next question's first request names the part: ${line}`)
	}
})

// The first open of a real project ended with nothing: one arrow sent the parts back, every drawing item then named a
// part or a frame ken had not taken, and those spent all the reply may send back before the model could fix one quote.
test('one arrow and one frame that fail leave the parts standing, and the items that only named them pass when sent again', async () => {
	const partIn = (id: string, part: string, path: string, text: string) => ({
		id,
		kind: 'part',
		part,
		frame: 'proc',
		quotes: [{ path, text }],
	})
	const things = [
		partIn('server', 'Server', 'src/server/serve.ts', PORT.text),
		partIn('engine', 'Chat engine', 'src/agent/answer.ts', 'export function answer() {}'),
	]
	const crossing = (n: number) => ({
		id: `ask-${n}`,
		kind: 'call',
		from: 'server',
		to: 'engine',
		text: 'asks',
		how: 'library',
		from_quotes: [{ path: IMPORT.path, text: IMPORT.text }],
	})
	const proc = (text: string) => ({
		id: 'proc',
		kind: 'process',
		name: 'ken',
		line: 'Where the server runs.',
		quotes: [{ path: 'src/server/serve.ts', text }],
	})
	const drawn = (frameQuote: string) => ({
		runtime: { frames: [proc(frameQuote)], things, crossings: Array.from({ length: 16 }, (_, n) => crossing(n)) },
	})
	const { events } = await ask([
		{ tool: 'ken__show', text: 'Two parts.', args: { layout: layout(PORT), views: drawn('export const port = 81') } },
		{
			tool: 'ken__show',
			args: { layout: layout({ path: IMPORT.path, text: IMPORT.text }), views: drawn(PORT.text) },
		},
		{ text: '' },
	])

	const { recorded } = replyIn(events)
	assert.equal(recorded.length, 1, 'the record holds the level once')
	const [stored] = recorded
	assert.ok(stored?.kind === 'layout', 'the record holds the level')
	assert.deepEqual(
		stored.parts.map((part) => part.name),
		['Server', 'Chat engine'],
	)
	assert.equal(stored.arrows.length, 1)
	assert.deepEqual(
		stored.views?.runtime?.things.map((thing) => thing.id),
		['server', 'engine'],
	)
	assert.equal(stored.views?.runtime?.crossings.length, 16)
})

test('a layout sent a second time unchanged stays in the reply and the record', async () => {
	const { events } = await ask([
		{ tool: 'ken__show', text: 'Two parts.', args: { layout: layout(IMPORT) } },
		{ tool: 'ken__show', args: { layout: layout(IMPORT) } },
		{ text: '' },
	])
	assert.deepEqual(
		cardsIn(events).map((card) => card.kind),
		['layout'],
	)
	assert.deepEqual(
		replyIn(events).recorded.map((entry) => entry.kind),
		['layout'],
	)
})

test('a layout the model sends without saying what the level is comes back naming the field, and passes once it says it', async () => {
	const { about, ...silent } = layout(IMPORT)
	const { events } = await ask([
		{ tool: 'ken__show', text: 'Two parts.', args: { layout: silent } },
		{ tool: 'ken__show', args: { layout: { ...silent, about } } },
		{ text: '' },
	])

	assert.deepEqual(
		sentBackIn(events).map((each) => [each.what, each.problems.join(' ').includes('about')]),
		[['The layout', true]],
	)
	const [card] = cardsIn(events)
	assert.equal(card?.kind === 'layout' && card.layout.about, about)
})

test('a part named as the part it sits in goes back to the model, so the reader never meets Server inside Server', async () => {
	await ask([{ tool: 'ken__show', args: { layout: layout(IMPORT) } }, { text: '' }])
	const inside = (name: string) => ({
		within: ['src/server'],
		about: 'How the server serves the page.',
		parts: [
			{ name, job: 'listens on a port', paths: ['src/server/serve.ts'] },
			{ name: 'Routes', job: 'picks the handler', paths: ['src/server/routes.ts'] },
		],
		arrows: [],
	})
	const { events } = await ask([
		{ tool: 'ken__show', text: 'Two parts inside.', args: { layout: inside('server') } },
		{ tool: 'ken__show', args: { layout: inside('Listener') } },
		{ text: '' },
	])
	assert.deepEqual(
		sentBackIn(events).map((each) => [
			each.what,
			/part 1 \("server"\) has the name of the part it sits in/.test(each.problems.join(' ')),
		]),
		[['The layout', true]],
	)
	const [card] = cardsIn(events)
	assert.deepEqual(card?.kind === 'layout' && card.layout.parts.map((part) => part.name), ['Listener', 'Routes'])
})
