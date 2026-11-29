// Measures what a note of live mode costs. For each commit it makes a fresh copy of the project and of KEN_HOME, turns
// live mode on, and then lets the change land the way a coding agent would: as the commit itself, or as the same
// change left uncommitted in the working tree. Live mode sees it and writes its note, and the script writes one line
// with what that note cost and what came back. A small proxy sits between ken and the model endpoint: it counts the
// requests and the bytes ken sent, adds up the usage the endpoint reports, and holds a request that gets a 429 until
// the endpoint is free. The bytes are what ken sent; the endpoint's token count for the same request varies.
//
// node scripts/bench/live-notes.ts --repo <git repo> --commits <hash,hash> --out <dir>
//   [--kinds commit,uncommitted] [--times 1] [--label main] [--port 4460]
// The model is the one ken would ask: KEN_MODEL, KEN_BASE_URL and KEN_API_KEY_ENV.
import { execFileSync } from 'node:child_process'
import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { openProject, type QuestionView } from '../../src/server/index.ts'

const KINDS = ['commit', 'uncommitted'] as const
type Kind = (typeof KINDS)[number]

const { values } = parseArgs({
	options: {
		repo: { type: 'string' },
		commits: { type: 'string' },
		out: { type: 'string' },
		kinds: { type: 'string', default: 'commit' },
		times: { type: 'string', default: '1' },
		label: { type: 'string', default: 'run' },
		port: { type: 'string', default: '4460' },
	},
})
const { repo, out } = values
const upstream = process.env.KEN_BASE_URL
if (!repo || !out || !values.commits || !upstream || !process.env.KEN_MODEL || !process.env.KEN_API_KEY_ENV) {
	process.stderr.write('Give --repo, --commits and --out, and set KEN_MODEL, KEN_BASE_URL and KEN_API_KEY_ENV.\n')
	process.exit(2)
}
const kinds = values.kinds.split(',').flatMap((each) => KINDS.filter((kind) => kind === each))
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

// What the proxy saw during one run. turns holds, for each request, the bytes ken sent, how many messages and tools
// it held, and its shape: each message's role, its bytes, and the fields it has beside its content, so a run shows
// where its bytes went.
type Seen = {
	requests: number
	busy: number
	failed: number
	input: number
	output: number
	bytes: number
	turns: { bytes: number; messages: number; tools: number; system: number; shape: string[] }[]
}
const unseen = (): Seen => ({ requests: 0, busy: 0, failed: 0, input: 0, output: 0, bytes: 0, turns: [] })
let seen = unseen()

const proxy = createServer(async (req, res) => {
	let body = ''
	for await (const part of req) body += part
	const url = `${upstream.replace(/\/v1\/?$/, '')}${req.url ?? '/'}`
	const headers: Record<string, string> = {}
	for (const [name, value] of Object.entries(req.headers)) {
		if (typeof value === 'string' && !['host', 'content-length', 'connection'].includes(name)) headers[name] = value
	}
	for (;;) {
		const answer = await fetch(url, { method: req.method ?? 'POST', headers, body })
		const text = await answer.text()
		if (answer.status === 429) {
			seen.busy += 1
			await sleep(5000)
			continue
		}
		if (answer.status !== 200) seen.failed += 1
		else {
			const sent = JSON.parse(body) as { messages?: { role: string; content: unknown }[]; tools?: unknown[] }
			const system = sent.messages?.find((message) => message.role === 'system')
			seen.requests += 1
			seen.bytes += Buffer.byteLength(body)
			seen.turns.push({
				bytes: Buffer.byteLength(body),
				messages: sent.messages?.length ?? 0,
				tools: Buffer.byteLength(JSON.stringify(sent.tools ?? [])),
				system: Buffer.byteLength(JSON.stringify(system?.content ?? '')),
				shape: (sent.messages ?? []).map((message) => {
					const extra = Object.keys(message).filter((key) => key !== 'role' && key !== 'content')
					return `${message.role} ${Buffer.byteLength(JSON.stringify(message))}${extra.length > 0 ? ` ${extra.join('+')}` : ''}`
				}),
			})
			const usage = usageOf(text)
			seen.input += usage.input
			seen.output += usage.output
		}
		res.writeHead(answer.status, { 'content-type': answer.headers.get('content-type') ?? 'application/json' })
		res.end(text)
		return
	}
})
const proxyPort = Number(values.port)
await new Promise<void>((resolve) => proxy.listen(proxyPort, '127.0.0.1', resolve))

// The endpoint streams server-sent events, or answers with one JSON body; either carries the request's tokens.
function usageOf(text: string): { input: number; output: number } {
	let found = { input: 0, output: 0 }
	const take = (usage: { prompt_tokens?: number; completion_tokens?: number } | undefined) => {
		if (usage) found = { input: usage.prompt_tokens ?? 0, output: usage.completion_tokens ?? 0 }
	}
	if (text.startsWith('{')) take(JSON.parse(text).usage)
	for (const line of text.split('\n')) if (line.startsWith('data: {')) take(JSON.parse(line.slice(6)).usage)
	return found
}

await mkdir(out, { recursive: true })
for (let time = 1; time <= Number(values.times); time += 1) {
	for (const commit of values.commits.split(',')) {
		for (const kind of kinds) {
			const line = await runOnce(commit, kind)
			await appendFile(path.join(out, 'runs.ndjson'), `${JSON.stringify(line)}\n`)
			process.stdout.write(`${JSON.stringify({ ...line, turns: undefined })}\n`)
		}
	}
}
proxy.close()
process.exit(0)

async function runOnce(commit: string, kind: Kind) {
	const id = `${values.label}-${commit.slice(0, 7)}-${kind}-${new Date().toISOString().replaceAll(/[:.]/g, '-')}`
	const work = path.join(out as string, 'work', id)
	const copy = path.join(work, 'repo')
	await mkdir(work, { recursive: true })
	git(work, 'clone', '--quiet', repo as string, 'repo')
	const head = git(copy, 'rev-parse', commit)
	const base = git(copy, 'rev-parse', `${commit}^`)
	git(copy, 'checkout', '--quiet', '--detach', base)
	const changed = git(copy, 'diff', '--shortstat', base, head)
	seen = unseen()
	const opened = await openProject({
		directory: copy,
		flags: {},
		env: {
			...process.env,
			KEN_HOME: path.join(work, 'home'),
			KEN_BASE_URL: `http://127.0.0.1:${proxyPort}/v1`,
			KEN_BACKGROUND: 'off',
			KEN_SESSIONS: 'off',
		},
	})
	if (opened.kind !== 'ok' || !opened.project.live) {
		return { label: values.label, commit: head.slice(0, 7), kind, outcome: 'error: ken could not open live mode' }
	}
	const { project } = opened
	const { live } = project as { live: NonNullable<typeof project.live> }
	const noted = new Promise<QuestionView>((resolve) => {
		live.subscribe((event) => event.kind === 'note' && resolve(event.view))
	})
	const started = performance.now()
	try {
		await live.start()
		// The change lands after live mode has seen the project without it, as it does beside a coding agent.
		if (kind === 'commit') git(copy, 'checkout', '--quiet', '--detach', head)
		else execFileSync('git', ['apply'], { cwd: copy, input: execFileSync('git', ['diff', base, head], { cwd: copy }) })
		const view = await Promise.race([noted, sleep(15 * 60_000).then(() => null)])
		const wall = Math.round((performance.now() - started) / 100) / 10
		if (view === null)
			return { label: values.label, commit: head.slice(0, 7), kind, outcome: 'error: no note in 15 minutes' }
		const { entry } = view
		await writeFile(path.join(out as string, `${id}.json`), JSON.stringify({ entry, turns: seen.turns }, null, 1))
		const steps = entry.steps.flatMap((step) => (step.kind === 'tool' ? [step.text.split(' ')[0] ?? ''] : []))
		const tools: Record<string, number> = {}
		for (const step of steps) tools[step] = (tools[step] ?? 0) + 1
		const items = entry.outcome === 'answered' ? entry.reply.items : []
		const words = items.flatMap((item) => (item.kind === 'words' ? item.text.split(/\s+/) : [])).length
		return {
			label: values.label,
			commit: head.slice(0, 7),
			kind,
			changed,
			inputTokens: entry.usage?.inputTokens ?? null,
			outputTokens: entry.usage?.outputTokens ?? null,
			seconds: entry.usage?.seconds ?? null,
			wall,
			requests: seen.requests,
			bytes: {
				sent: seen.bytes,
				first: seen.turns[0]?.bytes ?? 0,
				tools: seen.turns[0]?.tools ?? 0,
				system: seen.turns[0]?.system ?? 0,
			},
			actions: tools,
			sentBack: entry.steps.filter((step) => step.kind === 'sent-back').length,
			cards: items.filter((item) => item.kind === 'card').length,
			words,
			outcome: entry.outcome,
			proxy: { input: seen.input, output: seen.output, busy: seen.busy, failed: seen.failed },
			turns: seen.turns,
		}
	} catch (error) {
		return { label: values.label, commit: head.slice(0, 7), kind, outcome: `error: ${String(error)}` }
	} finally {
		await live.off()
		await project.close()
	}
}
