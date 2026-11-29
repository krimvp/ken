// The layers of the canvas: a second reading of the same blocks. "Processes" lights the parts one drawn process
// passes through and numbers them in order. "Changes" shows what a span of commits or one change touched. "What you
// know" shows what ken thinks the reader knows of each part, large. A layer never moves a block.
import { partOf } from '../project/walk.js'

export const LAYER_NAMES = { processes: 'Processes', changes: 'Changes', know: 'What you know' }

// The parts a drawn process passes through, in order: each of its steps, as GET /api/processes sends them, passes
// through every part that holds a file it quotes, in the order it quotes them, so a step that quotes a call and the
// code it reaches lights both parts. Steps in a row in one part are one stop there, under the number of the first,
// and a step that comes back to a part stops there once.
// The answer has, for each block of the level, the numbers of the steps that stop there, which are the numbers the
// Processes page gives them, and how many stops there are.
export function processStops(steps, boxes) {
	const stops = []
	let last = -1
	for (const step of steps) {
		for (const quote of step.quotes) {
			const part = typeof quote.path === 'string' ? partOf(quote.path, boxes) : -1
			if (part < 0) continue
			const here = (stop) => stop.part === part && stop.n === step.n
			if (part !== last && !stops.some(here)) stops.push({ part, n: step.n })
			last = part
		}
	}
	return {
		count: stops.length,
		byBlock: boxes.map((_, i) => stops.flatMap((stop) => (stop.part === i ? [stop.n] : []))),
	}
}

// The spans and changes the "Changes" layer offers, from what the server lists: what landed in the last days first,
// then the newest merge.
export function changeChoices(changes) {
	const since = changes.filter((choice) => choice.kind === 'since')
	const merge = changes.find((choice) => choice.kind === 'merge')
	const pull = merge?.name.match(/Merge pull request #(\d+)/)
	return [
		...since.map((choice) => ({ change: choice.change, name: choice.name.slice(0, choice.name.lastIndexOf(': ')) })),
		...(merge
			? [{ change: merge.change, name: pull ? `Pull request #${pull[1]}` : 'The newest merge', merge: true }]
			: []),
	]
}
