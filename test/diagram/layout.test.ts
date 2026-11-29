import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkLayout, type LayoutDraft } from '../../src/diagram/index.ts'
import { gitRepository } from '../../src/repo/index.ts'
import { buildRepository } from '../fixtures/build-repository.ts'

const { root } = buildRepository([
	{
		message: 'feat: start',
		files: {
			'src/server/serve.ts':
				"import { answer } from '../agent/answer.ts'\nexport const port = 80\nexport const restored = 1\n// the answers come from\n// ../agent/answer.ts\nexport const reply = answer()\nexport const late = 2 // answer comes later\n",
			'src/server/paths.h': '#define ANSWER "../agent/answer.ts"\n',
			'src/agent/answer.ts': "import { save } from '../store/save.ts'\nexport function answer() {}\n",
			'src/store/save.ts': 'export function save() {}\n',
			'README.md': '# demo\n',
		},
	},
])
const repo = gitRepository(root)
const IMPORT = { path: 'src/server/serve.ts', commit: 'HEAD', text: "import { answer } from '../agent/answer.ts'" }

function draft(change: Partial<LayoutDraft> = {}): LayoutDraft {
	return {
		within: ['src'],
		at: undefined,
		parts: [
			{ name: 'Server', job: 'serves the page', paths: ['src/server'] },
			{ name: 'Chat engine', job: 'answers questions', paths: ['src/agent'] },
			{ name: 'Store', job: 'keeps what ken learned', paths: ['src/store'] },
		],
		arrows: [{ from: 'Server', to: 'Chat engine', text: 'asks', quotes: [IMPORT] }],
		...change,
	}
}

const base = draft()
const [server, agent] = base.parts
const arrow = base.arrows[0]
if (!server || !agent || !arrow) throw new Error('the draft has its parts and its arrow')

test('a layout whose arrow quotes an import line in its from part naming its to part is accepted, with git ids for its paths', async () => {
	const checked = await checkLayout(repo, base, { where: 'The layout', needsAbout: false })
	assert.ok(checked.kind === 'ok', JSON.stringify(checked))
	assert.deepEqual(
		checked.layout.parts.map((part) => [part.name, part.places.map((place) => place.path)]),
		[
			['Server', ['src/server']],
			['Chat engine', ['src/agent']],
			['Store', ['src/store']],
		],
	)
	assert.ok(checked.layout.parts.every((part) => part.places.every((place) => /^[0-9a-f]{40}$/.test(place.id))))
	assert.deepEqual(
		checked.layout.arrows.map((each) => [each.from, each.text, each.to, each.quotes[0]?.startLine]),
		[['Server', 'asks', 'Chat engine', 1]],
	)
})

test('a C preprocessor line such as #define is code, so an arrow may quote it', async () => {
	const define = { path: 'src/server/paths.h', commit: 'HEAD', text: '#define ANSWER "../agent/answer.ts"' }
	const checked = await checkLayout(repo, draft({ arrows: [{ ...arrow, quotes: [define] }] }), {
		where: 'The layout',
		needsAbout: false,
	})
	assert.ok(checked.kind === 'ok', JSON.stringify(checked))
})

test('each broken rule of the level or a part refuses the layout and names the problem', async () => {
	const cases: [string, LayoutDraft, RegExp][] = [
		[
			'a path with no file',
			draft({ parts: [server, { ...agent, paths: ['src/nothing'] }] }),
			/src\/nothing holds no file/,
		],
		[
			'a path outside the scope',
			draft({ parts: [server, { ...agent, paths: ['README.md'] }], arrows: [] }),
			/README\.md is outside src/,
		],
		[
			'two parts sharing a file',
			draft({ parts: [server, { ...agent, paths: ['src/agent', 'src/server/serve.ts'] }] }),
			/share src\/server/,
		],
		['one part', draft({ parts: [server], arrows: [] }), /1 parts\. Name 2 to 6/],
		[
			'seven parts',
			draft({
				parts: Array.from({ length: 7 }, (_, n) => ({ name: `P${n}`, job: 'j', paths: ['src/agent'] })),
				arrows: [],
			}),
			/7 parts/,
		],
		['nine arrows', draft({ arrows: Array.from({ length: 9 }, () => arrow) }), /9 arrows\. Keep it to 8/],
		['an about past its limit', draft({ about: 'x'.repeat(241) }), /about has 241 characters\. Keep it to 240/],
	]
	for (const [what, each, problem] of cases) {
		const checked = await checkLayout(repo, each, { where: 'The layout', needsAbout: false })
		assert.ok(checked.kind === 'refused', `${what} is refused`)
		assert.match(checked.problems.join('\n'), problem, what)
	}
})

test('an arrow that breaks a rule is left out with its reason, and the parts and the other arrows stand', async () => {
	const cases: [string, LayoutDraft['arrows'][number], RegExp][] = [
		['an arrow to no part', { ...arrow, to: 'Nowhere' }, /ends at "Nowhere", which is no part/],
		['an arrow to itself', { ...arrow, to: 'Server' }, /from a part to itself/],
		['an arrow without a quote', { ...arrow, quotes: [] }, /has no quote/],
		[
			'a quote git does not have',
			{ ...arrow, quotes: [{ ...IMPORT, text: "import { ask } from '../agent/ask.ts'" }] },
			/quote 1:/,
		],
		[
			'a quote outside the from part',
			{ ...arrow, from: 'Store', to: 'Chat engine' },
			/src\/server\/serve\.ts, which is not in Store/,
		],
		['a quote that does not name the to part', { ...arrow, to: 'Store' }, /names no folder or file of Store \(store\)/],
		[
			'a quote whose lines are all comments',
			{ ...arrow, quotes: [{ ...IMPORT, text: '// the answers come from\n// ../agent/answer.ts' }] },
			/holds only comments/,
		],
		[
			'a quote that holds the name only inside a longer word',
			{ ...arrow, to: 'Store', quotes: [{ ...IMPORT, text: 'export const restored = 1' }] },
			/names no folder or file of Store/,
		],
	]
	for (const [what, broken, problem] of cases) {
		const checked = await checkLayout(repo, draft({ arrows: [broken, arrow] }), {
			where: 'The layout',
			needsAbout: false,
		})
		assert.ok(checked.kind === 'ok', `${what} leaves the layout standing`)
		assert.match(checked.leftOut.join('\n'), problem, what)
		assert.equal(checked.layout.parts.length, 3, what)
		assert.deepEqual(
			checked.layout.arrows.map((each) => [each.from, each.to]),
			[['Server', 'Chat engine']],
			what,
		)
	}
})

test('an arrow may quote the call its verb is about beside the line that names the other part, and no other line', async () => {
	const call = { ...IMPORT, text: 'export const reply = answer()' }
	const port = { ...IMPORT, text: 'export const port = 80' }
	const asks = { ...arrow, text: 'gets each reply from' }
	const check = async (quotes: (typeof IMPORT)[]) =>
		await checkLayout(repo, draft({ arrows: [{ ...asks, quotes }] }), { where: 'The layout', needsAbout: false })

	const withCall = await check([IMPORT, call])
	assert.ok(withCall.kind === 'ok')
	assert.deepEqual(
		withCall.layout.arrows.map((each) => [each.text, each.quotes.length]),
		[['gets each reply from', 2]],
	)

	const unrelated = await check([IMPORT, port])
	assert.ok(unrelated.kind === 'ok')
	assert.equal(unrelated.layout.arrows.length, 0, 'a line that uses nothing the import brings in proves nothing')
	assert.match(unrelated.leftOut.join(' '), /quote 2 neither names a folder or file of Chat engine nor uses a name/)

	// The import's path goes through the folder agent and its file is answer.ts: neither word in a line makes it a call.
	const inComment = await check([IMPORT, { ...IMPORT, text: 'export const late = 2 // answer comes later' }])
	assert.ok(inComment.kind === 'ok')
	assert.equal(inComment.layout.arrows.length, 0, 'a word in a comment is not a use')

	const callAlone = await check([call])
	assert.ok(callAlone.kind === 'ok')
	assert.equal(callAlone.layout.arrows.length, 0, 'a call alone does not say which part it reaches')
})
