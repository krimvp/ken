// A note can answer a definition on its own. For a question about how the topic works, show it while
// the model reads. In both cases the reader gets the quoted lines where they are now.
import { checkQuote } from '../checks/index.ts'
import { codeHash, type RecordRead, type RecordStore, sameName } from '../record/index.ts'
import type { Repository } from '../repo/index.ts'
import type { Item } from './reply/reply.ts'

export type TopicAnswer = { item: Item; complete: boolean }

export async function topicAnswer(
	repo: Repository,
	source: RecordRead | RecordStore,
	question: string,
	signal?: AbortSignal,
): Promise<TopicAnswer | null> {
	const text = question
		.trim()
		.toLowerCase()
		.replaceAll(/\s+/g, ' ')
		.replace(/[?.!]$/, '')
	const direct =
		/^(?:please |can you |could you )?(?:what is|what's|explain|briefly explain|define) (.+)$/.exec(text) ??
		/^what does (.+) mean$/.exec(text)
	// Match the whole question so a request about a different revision never gets today's note.
	const name =
		direct?.[1] ??
		/^(?:how does|why does|what does) (.+) (?:work|do|matter)$/.exec(text)?.[1] ??
		/^(?:how|where|why) is (.+) (?:used|defined|needed|implemented|called)$/.exec(text)?.[1]
	if (!name || /:\d/.test(name)) return null
	const record = 'read' in source ? await source.read() : source
	const subject = name.replace(/^`(.+)`$/, '$1')
	const matches = record.current.filter(
		(entry) =>
			entry.kind === 'topic' &&
			(sameName(entry.name, subject) || (subject.startsWith('the ') && sameName(entry.name, subject.slice(4)))),
	)
	const topic = matches[0]
	if (matches.length !== 1 || topic?.kind !== 'topic' || !topic.quotes.length) return null
	const note = record.current.findLast((entry) => entry.kind === 'note' && entry.topic === topic.id)
	if (note?.kind !== 'note' || !note.text.trim()) return null
	const head = await repo.resolve('HEAD', signal)
	if (head.kind !== 'ok') return null
	const checks = await Promise.all(
		topic.quotes.map(({ path, text, startLine }) =>
			checkQuote(repo, { path, text, line: startLine, commit: head.commit }, signal),
		),
	)
	const quotes = checks.flatMap((check) =>
		check.kind === 'verified' && check.quote.path && !check.alsoAt.length ? [check.quote] : [],
	)
	if (quotes.length !== topic.quotes.length || codeHash(quotes) !== note.codeHash) return null
	return {
		item: {
			kind: 'card',
			card: { kind: 'claim', claim: { text: note.text, label: 'inferred', topic: topic.name, quotes } },
		},
		complete: direct !== null,
	}
}
