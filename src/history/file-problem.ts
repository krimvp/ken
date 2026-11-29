import path from 'node:path'
import { getSystemErrorMessage } from 'node:util'
import { kenHome } from './file-history.ts'

const NEEDED: Record<string, string> = {
	mkdir: 'make the folder',
	open: 'open',
	stat: 'look at',
	lstat: 'look at',
	scandir: 'list the folder',
}

// One line for a file or folder ken could not read or write: what ken needed, the path, and why. The command line and
// the server say it in place of a stack trace, since the cause is the user's disk, not ken's code. null means the
// error is not one of these, so the caller treats it as a bug.
export function fileProblem(error: unknown, env: Record<string, string | undefined>): string | null {
	if (!(error instanceof Error) || !('syscall' in error) || !('path' in error) || !('errno' in error)) return null
	const { syscall, path: file, errno } = error
	if (typeof syscall !== 'string' || typeof file !== 'string' || typeof errno !== 'number') return null
	const why =
		'code' in error && error.code === 'ENOTDIR'
			? 'a part of that path is a file where ken needs a folder'
			: getSystemErrorMessage(errno)
	const home = kenHome(env)
	const where =
		file === home || file.startsWith(home + path.sep)
			? ' ken keeps its own files there. Set KEN_HOME to keep them in another folder.'
			: file.split(path.sep).includes('.ken')
				? ' ken keeps the project record there.'
				: ''
	return `ken could not ${NEEDED[syscall] ?? syscall} ${file}: ${why}.${where}`
}
