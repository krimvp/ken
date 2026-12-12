// ken's queue of model runs. A job is one run of ken's model that makes one thing: the parts of a level, a part's
// brief, the answer to a question, a drawn process, a live note. The server says how to run a job, which jobs ken
// wants and how far each is from what the reader looks at. The queue decides the order, how many run at once, and
// which background job gives way when the reader asks for something. It holds nothing on disk: the server builds it
// again from what is missing each time it starts.

// 1 the reader asked or pressed it; 2 it fills what the reader looks at now; 3 the layer below what they opened; 4
// everything else.
export type Rank = 1 | 2 | 3 | 4

// key names what the job makes, so two jobs for one thing are one job. order places a background job within its rank,
// lowest first. yields says it gives way to the reader; a live note does not, as the reader turned live mode on and a
// note stopped halfway is lost, and nor does the run that names the top parts. holds names the things it makes, such
// as the parts a brief explains: no job starts while another running job holds one of them. work is what the server
// needs to run it.
export type JobAsk<W> = {
	key: string
	kind: string
	concept: string | null
	title: string
	order: number
	yields: boolean
	// A reply already checked against git needs no model slot.
	local?: boolean
	holds?: string[]
	work: W
}

export type JobState =
	| { kind: 'waiting' }
	| { kind: 'running'; startedAt: number; actions: number }
	| { kind: 'done'; skipped: boolean }
	| { kind: 'failed'; why: string }

// What the page sees of one job. place counts from 1 among the jobs that wait, in the order they will run, and
// startsIn is the seconds until a waiting job starts, by the estimate, null when ken cannot tell. A job that failed
// says why in reason, and retryIn is the seconds until ken tries it again, when it will.
export type JobView = {
	key: string
	kind: string
	concept: string | null
	title: string
	rank: Rank
	by: 'reader' | 'ken'
	state: JobState
	place: number | null
	startsIn: number | null
	reason: string | null
	retryIn: number | null
}

// The jobs that wait or run, and the seconds until the last ends by the estimate, null when none is left or ken
// cannot tell.
export type Left = { jobs: number; seconds: number | null }

// How a run ended when it threw nothing. A model that refused or failed the request may answer later, so the job is
// tried again; a run that made nothing would make nothing again.
export type Ran = { kind: 'ran' } | { kind: 'model-error'; why: string }

type Job<W, L> = JobAsk<W> & {
	// Who asked first. A job ken started that the reader stopped is not queued again by itself.
	from: 'reader' | 'ken'
	asked: boolean
	state: JobState
	// A job that gave way to the reader goes back to the head of its rank.
	bumped: number
	seq: number
	stop: AbortController | null
	// The run now going: a job that gave way runs again, so its run ends long before the job does.
	attempt: Promise<void> | null
	// A paused run waits in line with its session open and its parts still held.
	resume: (() => void) | null
	lines: L[]
	followers: Set<(line: L) => void>
	ended: Promise<void>
	end: () => void
	retryAt: number | null
}

// run makes the job's thing: it may call say with each line a follower should see, and acted with each action of the
// model. fresh says a background job's thing exists already, so the job is skipped. rankOf ranks a background job by
// what the reader looks at now. ended is told when any job ends, so the server can want what is missing next.
export type QueueDeps<W, L> = {
	parallel: number
	run(
		job: JobAsk<W> & { readonly asked: boolean },
		signal: AbortSignal,
		say: (line: L) => void,
		acted: () => void,
		yieldToReader: () => Promise<void>,
	): Promise<Ran>
	fresh(job: JobAsk<W>): Promise<boolean>
	rankOf(job: JobAsk<W>): Exclude<Rank, 1>
	ended?(job: JobView): void
}

// The jobs that ended stay in the list for a while, so the page can say what ken did.
const KEPT_ENDED = 20
const GAVE_WAY = 'gave way to the reader'
// Only a run this young can be dropped outright. Older runs can pause between turns.
const YIELD_WITHIN = 20_000
// The estimate takes the median of the last runs of each kind.
const KEPT_TIMES = 5
// The waits before ken tries again a job the model refused, the last one repeated.
const RETRY_WAITS = [30_000, 120_000, 600_000]

export function jobQueue<W, L>(deps: QueueDeps<W, L>) {
	const jobs: Job<W, L>[] = []
	const listeners = new Set<(jobs: JobView[]) => void>()
	// A commit marks work already tried on that code. A failed or stopped job waits for the reader to ask again, but
	// one the model refused is tried again by itself after a wait.
	const tried = new Map<string, string | null>()
	let revision = ''
	// The model refusals of each thing so far, and when ken may try it again.
	const refused = new Map<string, { times: number; at: number }>()
	const timers = new Set<ReturnType<typeof setTimeout>>()
	// How many run at once. A model that refuses a request is told no more at once than it was serving.
	let slots = deps.parallel
	const took = new Map<string, number[]>()
	let seq = 0
	let bumps = 0
	let closed = false

	const rank = (job: Job<W, L>): Rank => (job.asked ? 1 : deps.rankOf(job))
	const live = (job: Job<W, L>) => job.state.kind === 'waiting' || job.state.kind === 'running'
	const running = () => jobs.filter((job) => job.state.kind === 'running')
	const usingModel = () => running().filter((job) => !job.local)

	// The waiting jobs in the order they will run.
	function line(): Job<W, L>[] {
		const ranked = jobs.filter((job) => job.state.kind === 'waiting').map((job) => ({ job, rank: rank(job) }))
		ranked.sort((a, b) => {
			if (a.job.asked || b.job.asked) return a.rank - b.rank || a.job.seq - b.job.seq
			// Finish paused sessions before opening new ones.
			if (Boolean(a.job.resume) !== Boolean(b.job.resume)) return a.job.resume ? -1 : 1
			return a.rank - b.rank || b.job.bumped - a.job.bumped || a.job.order - b.job.order || a.job.seq - b.job.seq
		})
		return ranked.map(({ job }) => job)
	}

	// Infinity stands for a time ken cannot tell: a kind with no finished run yet has none, since one run takes from
	// half a minute to a quarter of an hour by the model, and a first guess of a minute was wrong by ten times.
	function guess(kind: string): number {
		const times = took.get(kind)?.toSorted((a, b) => a - b) ?? []
		return times[Math.floor(times.length / 2)] ?? Number.POSITIVE_INFINITY
	}

	// Each waiting job starts when the slot that frees first is free, and holds it for the guess of its kind. A run
	// that has gone on past the guess of its kind ends at a time ken cannot tell, and so does all that waits on it.
	function estimate(): { startsIn: Map<Job<W, L>, number>; seconds: number | null } {
		const now = Date.now()
		const free = usingModel().map((job) => {
			if (job.state.kind !== 'running') return 0
			const rest = guess(job.kind) - (now - job.state.startedAt) / 1000
			return rest > 0 ? rest : Number.POSITIVE_INFINITY
		})
		while (free.length < slots) free.push(0)
		const startsIn = new Map<Job<W, L>, number>()
		for (const job of line()) {
			free.sort((a, b) => (a === b ? 0 : a - b))
			const at = free[0] ?? 0
			if (Number.isFinite(at)) startsIn.set(job, Math.round(at))
			free[0] = at + guess(job.kind)
		}
		const last = Math.max(0, ...free)
		return { startsIn, seconds: Number.isFinite(last) ? Math.round(last) : null }
	}

	function left(): Left {
		const count = jobs.filter(live).length
		return { jobs: count, seconds: count === 0 ? null : estimate().seconds }
	}

	function view(): JobView[] {
		const waiting = line()
		const { startsIn } = estimate()
		const ended = jobs.filter((job) => !live(job)).slice(-KEPT_ENDED)
		const shown = [...running(), ...waiting, ...ended]
		const now = Date.now()
		return shown.map((job) => ({
			key: job.key,
			kind: job.kind,
			concept: job.concept,
			title: job.title,
			rank: rank(job),
			by: job.asked ? 'reader' : 'ken',
			state: job.state,
			place: job.state.kind === 'waiting' ? waiting.indexOf(job) + 1 : null,
			startsIn: startsIn.get(job) ?? null,
			reason: job.state.kind === 'failed' ? job.state.why : null,
			retryIn: job.retryAt !== null && job.retryAt > now ? Math.ceil((job.retryAt - now) / 1000) : null,
		}))
	}

	function changed() {
		const now = view()
		for (const listener of listeners) listener(now)
	}

	function held(job: Job<W, L>) {
		if (!job.holds?.length) return false
		return jobs.some((other) => other !== job && other.stop && other.holds?.some((thing) => job.holds?.includes(thing)))
	}

	function readerWaiting() {
		return jobs.some((job) => job.asked && job.state.kind === 'waiting' && !held(job))
	}

	// Starts the first jobs in line while a slot is free.
	function pump() {
		if (closed) return
		let free = slots - usingModel().length
		for (const job of line()) {
			if (!job.local && free <= 0) continue
			if (held(job)) continue
			if (!job.local) free--
			if (job.resume) job.resume()
			else start(job)
		}
		if (readerWaiting()) makeRoom()
		changed()
	}

	function start(job: Job<W, L>) {
		const stop = new AbortController()
		let startedAt = Date.now()
		Object.assign(job, { state: { kind: 'running', startedAt, actions: 0 }, stop, lines: [] })
		if (job.from === 'ken' || tried.has(job.key)) tried.set(job.key, revision)
		const aborted = (): JobState =>
			!closed && gaveWay(stop.signal) && tried.get(job.key) !== null
				? { kind: 'waiting' }
				: { kind: 'failed', why: STOPPED }
		const say = (said: L) => {
			if (job.stop !== stop) return
			job.lines.push(said)
			for (const follower of job.followers) follower(said)
		}
		const acted = () => {
			if (job.state.kind === 'running' && job.stop === stop)
				job.state = { ...job.state, actions: job.state.actions + 1 }
			changed()
		}
		// Between model calls a run can lend its slot without losing the tools it already ran.
		const yieldToReader = async () => {
			const state = job.state
			if (closed || job.asked || stop.signal.aborted || state.kind !== 'running' || !readerWaiting()) return
			const pausedAt = Date.now()
			await new Promise<void>((resolve) => {
				const resume = () => {
					stop.signal.removeEventListener('abort', resume)
					job.resume = null
					startedAt += Date.now() - pausedAt
					job.state = { ...state, startedAt }
					resolve()
				}
				job.state = { kind: 'waiting' }
				job.resume = resume
				stop.signal.addEventListener('abort', resume, { once: true })
				pump()
			})
		}
		job.attempt = (async () => {
			let state: JobState
			try {
				const made = !job.asked && (await deps.fresh(job))
				if (stop.signal.aborted) state = aborted()
				else if (made) state = { kind: 'done', skipped: true }
				else {
					const ran = await deps.run(job, stop.signal, say, acted, yieldToReader)
					if (stop.signal.aborted) state = aborted()
					else if (ran.kind === 'model-error') {
						state = { kind: 'failed', why: ran.why }
						slots = Math.max(1, usingModel().filter((each) => each !== job).length)
						if (!job.asked) retryLater(job)
					} else {
						refused.delete(job.key)
						if (!job.local) {
							const times = [...(took.get(job.kind) ?? []), (Date.now() - startedAt) / 1000]
							took.set(job.kind, times.slice(-KEPT_TIMES))
						}
						state = { kind: 'done', skipped: false }
					}
				}
			} catch (error) {
				state = stop.signal.aborted ? aborted() : { kind: 'failed', why: messageOf(error) }
			}
			job.stop = null
			job.attempt = null
			if (state.kind === 'failed' && tried.has(job.key)) tried.set(job.key, null)
			job.state = state
			if (state.kind === 'waiting') job.bumped = ++bumps
			else finish(job)
			pump()
		})()
	}

	// ken tries the job again by itself after a wait that grows with each refusal.
	function retryLater(job: Job<W, L>) {
		const times = (refused.get(job.key)?.times ?? 0) + 1
		const wait = RETRY_WAITS[Math.min(times, RETRY_WAITS.length) - 1] ?? 0
		job.retryAt = Date.now() + wait
		refused.set(job.key, { times, at: job.retryAt })
		tried.delete(job.key)
		const { key, kind, concept, title, order, yields, holds, work } = job
		const timer = setTimeout(() => {
			timers.delete(timer)
			want({ key, kind, concept, title, order, yields, ...(holds ? { holds } : {}), work }, 'ken')
		}, wait)
		timers.add(timer)
	}

	function finish(job: Job<W, L>) {
		job.followers.clear()
		job.end()
		const ended = view().find((each) => each.key === job.key && each.state === job.state)
		if (ended) deps.ended?.(ended)
		const old = jobs.filter((each) => !live(each))
		for (const each of old.slice(0, Math.max(0, old.length - KEPT_ENDED))) jobs.splice(jobs.indexOf(each), 1)
	}

	// A reader's job finds no free slot: the background job furthest from what the reader looks at gives way, and runs
	// again later from the head of its rank. One that has run a while is not thrown away: the reader's job runs next.
	function makeRoom() {
		const busy = usingModel()
		if (busy.length < slots || busy.some((job) => job.stop?.signal.aborted)) return
		const now = Date.now()
		const young = (job: Job<W, L>) => job.state.kind === 'running' && now - job.state.startedAt < YIELD_WITHIN
		const yielding = busy
			.filter((job) => !job.asked && job.yields && young(job))
			.sort((a, b) => rank(b) - rank(a) || b.seq - a.seq)
			.at(0)
		yielding?.stop?.abort(GAVE_WAY)
	}

	// Asks for a job. One for the same thing that waits or runs is that job: the reader asking for it moves it to the
	// front. Returns null when ken should skip it or the queue has closed.
	function want(ask: JobAsk<W>, by: 'reader' | 'ken'): JobView | null {
		const job = add(ask, by)
		pump()
		return job && viewOf(job)
	}

	// Asks for each job before any starts, so the first to start is the first in line.
	function wantAll(asks: JobAsk<W>[], at = revision) {
		revision = at
		for (const ask of asks) add(ask, 'ken')
		pump()
	}

	function add(ask: JobAsk<W>, by: 'reader' | 'ken'): Job<W, L> | null {
		if (closed) return null
		const same = jobs.find((job) => job.key === ask.key && live(job))
		if (same) {
			if (by === 'reader' && !same.asked) {
				same.asked = true
				same.seq = ++seq
			}
			return same
		}
		const triedAt = tried.get(ask.key)
		if (by === 'ken' && (triedAt === null || triedAt === revision || (refused.get(ask.key)?.at ?? 0) > Date.now()))
			return null
		let end = () => {}
		const ended = new Promise<void>((resolve) => (end = resolve))
		const job: Job<W, L> = {
			...ask,
			from: by,
			asked: by === 'reader',
			state: { kind: 'waiting' },
			bumped: 0,
			seq: ++seq,
			stop: null,
			attempt: null,
			resume: null,
			lines: [],
			followers: new Set(),
			ended,
			end,
			retryAt: null,
		}
		jobs.push(job)
		return job
	}

	function viewOf(job: Job<W, L>): JobView | null {
		return view().find((each) => each.key === job.key && live(job)) ?? null
	}

	// Sends the lines a job has said so far and each one after, until the job ends or signal says the follower went.
	// Resolves when either happens. A follower that goes, as a closed tab does, leaves the job running.
	async function follow(key: string, onLine: (line: L) => void, signal?: AbortSignal): Promise<JobState | null> {
		const job = jobs.find((each) => each.key === key && live(each))
		if (!job) return null
		let left = () => {}
		const detached = new Promise<void>((resolve) => (left = resolve))
		const leave = () => {
			job.followers.delete(onLine)
			left()
		}
		for (const said of job.lines) onLine(said)
		job.followers.add(onLine)
		if (signal?.aborted) leave()
		else signal?.addEventListener('abort', leave, { once: true })
		await Promise.race([job.ended, detached])
		signal?.removeEventListener('abort', leave)
		return signal?.aborted ? null : job.state
	}

	// The reader pressed Stop on it.
	function stop(key: string) {
		const job = jobs.find((each) => each.key === key && live(each))
		if (!job) return
		// The reader said no to it, so ken does not queue it again by itself.
		if (job.from === 'ken') tried.set(job.key, null)
		if (job.stop) return job.stop.abort('stopped')
		job.state = { kind: 'failed', why: STOPPED }
		finish(job)
		pump()
	}

	// The reader pressed Start again on a job ken started that ended without its thing: ken may queue it again.
	function again(key: string) {
		if (tried.get(key) === null) tried.delete(key)
	}

	// A stopped run may still be winding down. Resolves when none is.
	async function settled() {
		while (true) {
			const ending = running().filter((job) => job.stop?.signal.aborted)
			if (ending.length === 0) return
			await Promise.all(ending.map((job) => job.attempt))
		}
	}

	// Stops every job and waits for the running ones to end. A job that gave way ends as stopped too.
	async function close() {
		closed = true
		for (const timer of timers) clearTimeout(timer)
		const ending = jobs.map((job) => {
			job.stop?.abort('stopped')
			return job.attempt
		})
		await Promise.all(ending)
		for (const job of jobs.filter(live)) {
			job.state = { kind: 'failed', why: STOPPED }
			job.followers.clear()
			job.end()
		}
	}

	function subscribe(listener: (jobs: JobView[]) => void): () => void {
		listeners.add(listener)
		return () => listeners.delete(listener)
	}

	// refocus: ranks change when the reader looks at something else.
	return { want, wantAll, follow, stop, again, settled, refocus: pump, view, left, subscribe, close }
}

const STOPPED = 'You stopped it.'

// A run that sees this gave way to the reader and runs again later, so it keeps nothing of what it did.
export function gaveWay(signal: AbortSignal): boolean {
	return signal.reason === GAVE_WAY
}

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error)
}
