import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type ChatEvent, startChat } from '../../src/agent/index.ts'
import { fileRecordStore } from '../../src/record/index.ts'
import { gitRepository } from '../../src/repo/index.ts'
import { buildRepository } from '../fixtures/build-repository.ts'
import { replyIn } from '../fixtures/chat-events.ts'
import { scriptedModel } from '../fixtures/scripted-model.ts'

const { root, hashes } = buildRepository([
	{ message: 'Set limits', files: { 'retry.ts': 'const attempts = 3\nconst delay = 100\nconst jitter = 5\n' } },
	{
		message: 'Wait less',
		files: { 'retry.ts': '// Limits\nconst attempts = 3\nconst delay = 50\nconst jitter = 5  \n' },
	},
])
const [before = '', head] = hashes
const store = fileRecordStore(root, gitRepository(root))
const topic = 'Retry policy'
const text = 'The caller can try three times.'
for (const [name, line, note] of [
	[topic, 'const attempts = 3', text],
	['Delay', 'const delay = 100', 'The caller waits 100 milliseconds.'],
	['Jitter', 'const jitter = 5', 'The wait varies by five milliseconds.'],
] as const) {
	const quotes = [{ path: 'retry.ts', commit: before, text: line }]
	const added = await store.append([{ kind: 'topic', name, quotes }], 'project')
	assert.ok(added.kind === 'appended' && added.entries[0])
	const id = added.entries[0].entry.id
	const saved = await store.append([{ kind: 'note', topic: id, text: note }], 'project')
	assert.equal(saved.kind, 'appended')
}

async function ask(question: string) {
	const model = await scriptedModel([{ text: 'I checked the details.' }])
	const apiKeyEnv = 'KEN_TEST_MODEL_KEY'
	process.env[apiKeyEnv] = 'scripted-model-key'
	const started = await startChat({
		directory: root,
		model: { model: 'scripted', baseUrl: model.baseUrl, apiKeyEnv },
		env: {},
	})
	assert.equal(started.kind, 'ok')
	const events: ChatEvent[] = []
	try {
		for await (const event of started.chat.ask(question)) events.push(event)
	} finally {
		await started.chat.close()
	}
	return { events, requests: model.requests }
}

test('a definition uses the saved note with its lines at the current commit and costs no model call', async () => {
	const { events, requests } = await ask('What is `retry policy`?')
	assert.equal(requests.length, 0)
	const reply = replyIn(events)
	const first = reply.items[0]
	assert.ok(first?.kind === 'card' && first.card.kind === 'claim')
	assert.equal(first.card.claim.text, text)
	assert.deepEqual(first.card.claim.quotes, [
		{ path: 'retry.ts', commit: head, text: 'const attempts = 3', startLine: 2, endLine: 2 },
	])
	assert.deepEqual(reply.topics, [topic])
	const usage = events.find((event) => event.kind === 'usage')
	assert.equal(usage?.inputTokens, 0)
	assert.equal(usage?.outputTokens, 0)
	assert.deepEqual(events.at(-1), { kind: 'done', outcome: 'answered' })
})

test('a deeper question shows the checked note while it waits and keeps only the answer', async () => {
	const { events, requests } = await ask('How does the retry policy work?')
	const preview = events.find((event) => event.kind === 'preview')
	assert.ok(preview?.item.kind === 'card' && preview.item.card.kind === 'claim')
	assert.equal(preview.item.card.claim.text, text)
	assert.equal(requests.length, 1)
	assert.deepEqual(replyIn(events).items, [{ kind: 'words', text: 'I checked the details.' }])
})

test('changed lines, a changed hash, two topics and an earlier revision leave the question to the model', async () => {
	for (const question of [
		'Explain delay.',
		'What is jitter?',
		'How do retry policy and delay interact?',
		'How does retry policy work at HEAD~1?',
	]) {
		const { events, requests } = await ask(question)
		assert.equal(requests.length, 1, question)
		assert.ok(!events.some((event) => event.kind === 'preview'), question)
	}
})
