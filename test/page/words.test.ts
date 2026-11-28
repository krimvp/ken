import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'

// The page is plain JavaScript in the browser, so the test loads it by path and says what it expects to find.
const { prose, proseBlocks }: { prose: (text: string) => string; proseBlocks: (text: string) => string[] } =
	await import(path.join(import.meta.dirname, '../../src/page/views/format.js'))

test("the model's marks show as bold and code, and nothing it writes becomes a tag", () => {
	assert.equal(
		prose('The **quote check** reads `a<b` & more'),
		'The <strong>quote check</strong> reads <code>a&lt;b</code> &amp; more',
	)
	assert.equal(prose('**<img src=x onerror=1>**'), '<strong>&lt;img src=x onerror=1&gt;</strong>')
	assert.equal(
		prose('`src/**/*.ts` and `a ** b`'),
		'<code>src/**/*.ts</code> and <code>a ** b</code>',
		'two stars inside code are code',
	)
	assert.equal(prose('2 ** 3 is 8'), '2 ** 3 is 8', 'stars with no partner stay as they are')
})

test('a longer telling becomes paragraphs and lists, steps numbered and cases as bullets', () => {
	assert.deepEqual(proseBlocks('A read can be refused:\n- **no-commit**\n- no-file\n\nThen:\n1. resolve\n2. read'), [
		'<p>A read can be refused:</p>',
		'<ul class="words-list"><li><strong>no-commit</strong></li><li>no-file</li></ul>',
		'<p>Then:</p>',
		'<ol class="words-list"><li>resolve</li><li>read</li></ol>',
	])
})
