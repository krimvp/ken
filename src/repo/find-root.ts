import { statSync } from 'node:fs'
import { runGit } from './run-git.ts'

// gitRepository needs the top of the work tree: git grep and the "." pathspec of log and diff see only the folder git
// runs in. message is the line for the user. When git has the folder but will not read it, such as a bare repository
// or one another user owns, the message is git's own, which often holds the fix.
export async function findRoot(
	directory: string,
): Promise<{ kind: 'ok'; root: string } | { kind: 'no-repository'; message: string }> {
	if (!statSync(directory, { throwIfNoEntry: false })?.isDirectory()) {
		return { kind: 'no-repository', message: `There is no folder ${directory}.` }
	}
	const run = await runGit(directory, ['rev-parse', '--show-toplevel'])
	if (run.kind === 'ok') return { kind: 'ok', root: run.stdout.trim() }
	const said = run.kind === 'failed' ? run.stderr : ''
	if (said === '' || said.includes('not a git repository')) {
		return { kind: 'no-repository', message: `${directory} is not inside a git repository.` }
	}
	return { kind: 'no-repository', message: `git will not read the project in ${directory}. It says:\n${said}` }
}
