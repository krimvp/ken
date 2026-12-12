// ken's chat engine and the only module that talks to a model. It starts an aigent session on one repository, the
// model explores with tools that only read, and each question streams events: the model's own words, and the cards it
// shows, each of which passed the quote check before the reader sees it.

export {
	BRIEF_BOUNDS,
	DRAWING_KINDS,
	DRAWINGS,
	type Drawing,
	type DrawingKind,
	type Point,
	wordCount,
} from './brief/brief.ts'
export type { ChatEvent, Cost, Outcome, Step } from './chat-event.ts'
export {
	MODEL_EXAMPLE,
	type ModelConfig,
	type ModelFlags,
	type ModelUnset,
	readModelConfig,
} from './model-config.ts'
export { type NoteFacts, noteQuestion } from './note-question.ts'
export { changedHunks, unverifiedSource } from './reply/check-card.ts'
export { onlyToolRequests } from './reply/file-turn.ts'
export {
	briefCoverage,
	CARD_KINDS,
	type Card,
	type CardKind,
	type Change,
	type Claim,
	firstWords,
	type Item,
	type Reply,
	type Risk,
	type Tour,
	type TourStop,
	WANTS,
	type Want,
	type Withdrawn,
} from './reply/reply.ts'
export type { Asking, QuestionFocus } from './reply/show-tool.ts'
export { type SavedAnswer, savedOpening } from './reply/thread-memory.ts'
export { type Chat, startChat } from './start-chat.ts'
export type { Fact, Known, KnownLevel, Memory, MemoryQuote } from './tools/memory-tool.ts'
export { type TopicAnswer, topicAnswer } from './topic-answer.ts'
