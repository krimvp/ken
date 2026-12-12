#!/usr/bin/env node
// The ken command. "ken chat" talks about a repository in the terminal. "ken ask" answers one question and exits, as
// text or as JSON for scripts. Exit code 0 means a reply, 1 means none, 2 means ken could not start. "ken chat" exits
// with 1 when any question got no reply, so a script that pipes questions in can tell that an answer is missing.
// "ken record" shows the project record, "ken map" the reader's understanding map, and "ken layout" one level of the
// project's layout. "ken decide" logs a decision a coding agent makes as it works, and "ken sessions" reads the
// sessions Claude Code saved for the project. None of these needs a model. "ken open" serves the page on 127.0.0.1.
// The lenses print their list with no model and exit with 0, and ask the agent to explain it when one is set.
// "ken live" writes notes in the terminal while a coding agent works, as "ken open --live" does on the page.
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import {
	type Chat,
	type ChatEvent,
	type Item,
	type Outcome,
	type Reply,
	readModelConfig,
	type Step,
	startChat,
} from '../agent/index.ts'
import { drawn } from '../diagram/index.ts'
import { fileProblem } from '../history/index.ts'
import { forReader } from '../map/index.ts'
import type { RecordEntry } from '../record/index.ts'
import { decide, optionProblem } from './decide.ts'
import { watchLive } from './live.ts'
import { lensQuestion } from './map/lens-question.ts'
import { mapOf, printMap } from './map/print-map.ts'
import { openPage } from './open-page.ts'
import { printLayout } from './print-layout.ts'
import { printRecord } from './print-record.ts'
import { printSessions } from './print-sessions.ts'
import { LEGEND, printQuestion } from './reply/print-reply.ts'

const USAGE = `Usage:
  ken chat [--repo <path>]
  ken ask "<question>" [--repo <path>] [--json]
  ken record [<id>] [--repo <path>] [--json]
  ken map [--repo <path>] [--json]
  ken layout [--at <ref>] [--within <path>]... [--change <a..b, branch, commit, since:14d, uncommitted or none>] [--repo <path>] [--json]
  ken catch-up [--repo <path>]
  ken area <path> [--repo <path>]
  ken follow-up [--repo <path>]
  ken who <author> [--since <day or Nd>] [--repo <path>]
  ken since <day or Nd> [--repo <path>]
  ken open [--repo <path>] [--port <n>] [--live]
  ken live [--repo <path>]
  ken decide --question <text> --chosen <text> --reason <text> --undo <how easy> [...]
  ken decide --json < decision.json
  ken sessions [<id>] [--repo <path>] [--json]
  ken --help
  ken --version

Name the model with --model, --base-url and --api-key-env,
or with KEN_MODEL, KEN_BASE_URL and KEN_API_KEY_ENV.
Run "ken decide --help" to see how a coding agent logs a decision.`

async function main(argv: string[]): Promise<number> {
	if (argv[0] === 'decide') return await decide(argv.slice(1))
	const parsed = parseCommand(argv)
	if (parsed.kind === 'usage') {
		process.stderr.write(`${parsed.problem}\n\n${USAGE}\n`)
		return 2
	}
	if (parsed.kind === 'help') {
		process.stdout.write(`${USAGE}\n`)
		return 0
	}
	if (parsed.kind === 'version') {
		const packageJson = readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
		process.stdout.write(`ken ${JSON.parse(packageJson).version}\n`)
		return 0
	}
	const { values } = parsed
	if (parsed.kind === 'record') return await printRecord(values.repo ?? process.cwd(), parsed.id, values.json === true)
	if (parsed.kind === 'sessions')
		return await printSessions(values.repo ?? process.cwd(), parsed.id, values.json === true)
	if (parsed.kind === 'map') return await printMap(values.repo ?? process.cwd(), values.json === true)
	if (parsed.kind === 'layout') {
		const raw = { at: values.at, within: values.within, change: values.change }
		return await printLayout(values.repo ?? process.cwd(), raw, values.json === true)
	}
	const flags = { model: values.model, baseUrl: values['base-url'], apiKeyEnv: values['api-key-env'] }
	if (parsed.kind === 'open') {
		return await openPage({
			directory: values.repo ?? process.cwd(),
			port: values.port,
			flags,
			live: values.live === true,
		})
	}
	if (parsed.kind === 'live') return await watchLive({ directory: values.repo ?? process.cwd(), flags })
	const directory = values.repo ?? process.cwd()
	const lens = parsed.kind === 'chat' || parsed.kind === 'ask' ? null : await lensQuestion(parsed, directory)
	if (lens?.kind === 'refused') {
		process.stderr.write(`${lens.message}\n`)
		return 2
	}
	if (lens) process.stdout.write(`${forReader(lens.text)}\n`)
	if (lens?.empty) return 0
	const config = readModelConfig(flags, process.env)
	if (config.kind !== 'ok') {
		// A lens has printed its list by now, and the list needs no model. With no model named, that is the whole job.
		const listed = lens !== null && config.missing.length > 0
		const unset = config.missing.map((setting) => setting.name).join(', ')
		process.stderr.write(
			listed
				? `ken has no model to explain this list. To have it explained, set ${unset}. "ken chat" prints a line to copy.\n`
				: `${config.message}\n`,
		)
		return listed ? 0 : 2
	}
	if (lens) process.stdout.write('\n')
	// A script that asks for JSON is not a reader, so its questions leave the reader's map alone.
	const opened = values.json ? null : await mapOf(directory)
	const reader =
		opened?.kind === 'ok'
			? { reader: { map: opened.map, notes: opened.notes, prefs: opened.prefs, readSaved: opened.history.readSaved } }
			: {}
	const started = await startChat({ directory, model: config.config, env: process.env, ...reader })
	if (started.kind !== 'ok') {
		process.stderr.write(`${started.message}\n`)
		return 2
	}
	const { chat } = started
	try {
		if (parsed.kind === 'chat') return await talk(chat)
		const question = parsed.kind === 'ask' ? parsed.question : (lens?.text ?? '')
		if (values.json) return await askForJson(chat, question)
		return (await printQuestion(chat.ask(question), process.stdout, process.stderr)) ? 0 : 1
	} finally {
		await chat.close()
	}
}

// What each command takes after its name: the arguments it needs, each in the words that name it when it is missing,
// whether one more may follow, and whether it prints JSON.
const COMMANDS = {
	chat: { needs: [], json: false },
	ask: { needs: ['a question in quotes, such as ken ask "What changed last week?"'], json: true },
	record: { needs: [], oneMore: true, json: true },
	sessions: { needs: [], oneMore: true, json: true },
	map: { needs: [], json: true },
	layout: { needs: [], json: true },
	'catch-up': { needs: [], json: false },
	area: { needs: ['a folder or a file, such as ken area src/api.'], json: false },
	'follow-up': { needs: [], json: false },
	who: { needs: ["an author's name or email, such as ken who ada@example.com."], json: false },
	since: { needs: ['a day or a number of days, such as ken since 2026-11-01 or ken since 14d.'], json: false },
	open: { needs: [], json: false },
	live: { needs: [], json: false },
} satisfies Record<string, { needs: string[]; oneMore?: true; json: boolean }>

function isCommand(name: string): name is keyof typeof COMMANDS {
	return Object.hasOwn(COMMANDS, name)
}

function parseCommand(argv: string[]) {
	const options = {
		help: { type: 'boolean', short: 'h' },
		version: { type: 'boolean' },
		repo: { type: 'string' },
		json: { type: 'boolean' },
		port: { type: 'string' },
		since: { type: 'string' },
		live: { type: 'boolean' },
		at: { type: 'string' },
		within: { type: 'string', multiple: true },
		change: { type: 'string' },
		model: { type: 'string' },
		'base-url': { type: 'string' },
		'api-key-env': { type: 'string' },
	} as const
	const usage = (problem: string) => ({ kind: 'usage', problem }) as const
	let parsed: ReturnType<typeof parseArgs<{ args: string[]; options: typeof options; allowPositionals: true }>>
	try {
		parsed = parseArgs({ args: argv, options, allowPositionals: true })
	} catch (error) {
		return usage(optionProblem('ken', error))
	}
	const { values, positionals } = parsed
	const [command, ...rest] = positionals
	if (values.help || command === 'help') return { kind: 'help' } as const
	if (values.version) return { kind: 'version' } as const
	if (command === undefined) return usage('Name a command.')
	if (!isCommand(command)) return usage(`ken does not know "${command}".`)
	const { needs, json, oneMore }: { needs: string[]; json: boolean; oneMore?: true } = COMMANDS[command]
	const missing = needs.findIndex((_, at) => !rest[at])
	if (missing !== -1) return usage(`ken ${command} needs ${needs[missing]}`)
	const extra = rest.slice(needs.length + (oneMore ? 1 : 0))
	if (extra.length > 0) {
		const quotes = needs.length > 0 ? ' Put quotes around an argument that has spaces.' : ''
		return usage(`ken ${command} does not take "${extra.join(' ')}".${quotes}`)
	}
	if (values.json && !json) return usage(`ken ${command} has no --json.`)
	const [first = ''] = rest
	// One case per command: a kind that names two commands would not narrow in main.
	switch (command) {
		case 'chat':
			return { kind: 'chat', values } as const
		case 'ask':
			return { kind: 'ask', values, question: first } as const
		case 'record':
			return { kind: 'record', values, id: rest[0] } as const
		case 'sessions':
			return { kind: 'sessions', values, id: rest[0] } as const
		case 'map':
			return { kind: 'map', values } as const
		case 'layout':
			return { kind: 'layout', values } as const
		case 'area':
			return { kind: 'area', values, path: first } as const
		case 'who':
			return { kind: 'who', values, author: first, since: values.since ?? 'question' } as const
		case 'since':
			return { kind: 'since', values, since: first } as const
		case 'open':
			return { kind: 'open', values } as const
		case 'live':
			if (values.live) return usage('ken live is live mode in the terminal, so it takes no --live.')
			return { kind: 'live', values } as const
		default:
			return { kind: command, values } as const
	}
}

async function talk(chat: Chat): Promise<number> {
	const terminal = process.stdin.isTTY === true
	const lines = createInterface({ input: process.stdin, output: process.stdout, terminal })
	let running: AbortController | undefined
	let unanswered = false
	lines.on('SIGINT', () => (running ? running.abort() : lines.close()))
	process.stdout.write(`ken reads ${chat.root}. Ask a question. Press Ctrl-D to leave.\n${LEGEND}\n`)
	// The input can close while ken answers, with more questions still in the queue.
	let prompting = terminal
	lines.once('close', () => {
		prompting = false
	})
	lines.setPrompt('> ')
	if (prompting) lines.prompt()
	for await (const line of lines) {
		const question = line.trim()
		if (question !== '') {
			if (!terminal) process.stdout.write(`${question}\n`)
			running = new AbortController()
			if (!(await printQuestion(chat.ask(question, running.signal), process.stdout, process.stderr))) unanswered = true
			running = undefined
		}
		if (prompting) lines.prompt()
	}
	process.stdout.write('\n')
	return unanswered ? 1 : 0
}

async function askForJson(chat: Chat, question: string): Promise<number> {
	const result: {
		outcome: Outcome | 'error'
		reply: Reply | null
		recorded: RecordEntry[]
		steps: Step[]
		usage: Extract<ChatEvent, { kind: 'usage' }> | null
		error: string | null
	} = { outcome: 'error', reply: null, recorded: [], steps: [], usage: null, error: null }
	for await (const event of chat.ask(question)) {
		if (event.kind === 'tool') result.steps.push({ kind: 'tool', text: event.step })
		if (event.kind === 'step') result.steps.push(event.step)
		if (event.kind === 'replied') {
			result.reply = { ...event.reply, items: event.reply.items.map(drawnItem) }
			result.recorded = event.recorded
		}
		if (event.kind === 'usage') result.usage = event
		if (event.kind === 'done') result.outcome = event.outcome
		if (event.kind === 'error') result.error = event.message
	}
	process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
	return result.outcome === 'answered' ? 0 : 1
}

// A diagram card in the JSON carries its Mermaid text, as the page gets it.
function drawnItem(item: Item): Item {
	if (item.kind !== 'card' || item.card.kind !== 'diagram') return item
	return { kind: 'card', card: { kind: 'diagram', diagram: drawn(item.card.diagram) } }
}

// A file ken could not read or write gets one line. Any other error is a bug in ken and keeps its stack trace.
process.exitCode = await main(process.argv.slice(2)).catch((error: unknown) => {
	const problem = fileProblem(error, process.env)
	if (problem === null) throw error
	process.stderr.write(`${problem}\n`)
	return 2
})
