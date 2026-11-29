import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { jobQueue } from '../../src/jobs/index.ts'

// The page is plain JavaScript in the browser, so the test loads it by path and says what it expects to find.
const { jobsLineHtml }: { jobsLineHtml: (jobs: object) => string } = await import(
	path.join(import.meta.dirname, '../../src/page/jobs/jobs.js')
)

test('a run ken tried twice shows once in the list, as it stands now', async (t) => {
	t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
	const queue = jobQueue<null, string>({
		parallel: 1,
		run: async () => ({ kind: 'model-error', why: 'The endpoint said no.' }),
		fresh: async () => false,
		rankOf: () => 4,
	})
	const flush = () => new Promise((resolve) => setImmediate(resolve))
	const brief = { key: 'brief', kind: 'explain', concept: null, title: 'ken is explaining Core.', order: 0 }
	queue.want({ ...brief, yields: true, work: null }, 'ken')
	await flush()
	t.mock.timers.tick(30_000)
	await flush()
	assert.equal(queue.view().length, 2, 'the queue holds both tries')

	const list = jobsLineHtml({ list: queue.view(), left: queue.left(), open: true, sent: null })
	assert.equal(list.match(/<li class="k-job /g)?.length, 1)
	assert.match(list, /The endpoint said no\. ken tries again in about 2 minutes\./)
})
