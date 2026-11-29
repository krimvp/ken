import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { type ChatEvent, startChat } from '../../src/agent/index.ts'
import { buildRepository } from '../fixtures/build-repository.ts'
import { scriptedModel } from '../fixtures/scripted-model.ts'

// The page is plain JavaScript in the browser, so the test loads it by path and says what it expects to find.
const { endedHtml }: { endedHtml: (q: { outcome: string; error: string }, turn: number) => string } = await import(
	path.join(import.meta.dirname, '../../src/page/views/states.js')
)

const KEY_ENV = 'KEN_TEST_MODEL_KEY'
process.env[KEY_ENV] = 'scripted-model-key'

test("a reply the model endpoint refused shows ken's sentence, then the endpoint's own words alone under What came back", async () => {
	const { root } = buildRepository([{ message: 'feat: start', files: { 'README.md': '# demo\n' } }])
	const said = 'model "scripted" not found. Try another.'
	const model = await scriptedModel([{ status: 404, body: JSON.stringify({ error: { message: said } }) }])
	const started = await startChat({
		directory: root,
		model: { model: 'scripted', baseUrl: model.baseUrl, apiKeyEnv: KEY_ENV },
		env: {},
	})
	if (started.kind !== 'ok') throw new Error(started.message)
	const events: ChatEvent[] = []
	for await (const event of started.chat.ask('What is this?')) events.push(event)
	await started.chat.close()
	const ending = events.at(-1)
	if (ending?.kind !== 'error') assert.fail(`the question ended as ${JSON.stringify(ending)}`)

	const html = endedHtml({ outcome: 'error', error: ending.message }, 0)
	assert.ok(
		html.includes('<pre>model &quot;scripted&quot; not found. Try another.</pre>'),
		`the endpoint's words stand alone: ${html}`,
	)
	assert.match(html, /<p>[^<]*404[^<]*<\/p>\s*<p class="muted">What came back:<\/p>/, "ken's sentence comes first")
	assert.match(
		html,
		/It fails the same way until you fix the setting/,
		'a wrong model name fails again until it is fixed',
	)
})
