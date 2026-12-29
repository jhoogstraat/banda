import { PermissionMode, type Thread } from './gen/banda/v1/banda_pb.js';

// The composer chip's labels for the thread's permission mode, in menu order.
export const permissionModes: Record<string, PermissionMode> = {
	'Bypass permissions': PermissionMode.BYPASS,
	'Ask before edits and commands': PermissionMode.ASK,
	'Accept edits': PermissionMode.ACCEPT_EDITS,
	Plan: PermissionMode.PLAN
};
export const permissionLabel = (m?: PermissionMode) =>
	Object.keys(permissionModes).find((k) => permissionModes[k] === m) ?? 'Bypass permissions';

// Narrower "always allow" rules than the whole tool, in Claude Code's syntax (the runner matches them):
// a command and its subcommand for Bash, the file's directory for edits. '' when none makes sense.
export function narrowRule(tool: string, args: Record<string, any>): string {
	if (tool === 'Bash') {
		const command = String(args.command ?? '').trim();
		if (!command || /[;&|<>$`()\n\\]/.test(command)) return '';
		const [a, b] = command.split(/\s+/);
		return `Bash(${b && /^[a-z][\w:-]*$/.test(b) ? `${a} ${b}` : a}:*)`;
	}
	if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
		const path = String(args.file_path ?? args.notebook_path ?? '').replace(/^\/home\/banda\/work\//, '');
		const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
		return dir && !dir.startsWith('/') && !dir.split('/').includes('..') ? `Edit(${dir}/**)` : '';
	}
	return '';
}

// How a rule reads in a button or the Allowed list: "npm test …", "edits in src/".
export const ruleLabel = (rule: string) =>
	rule.replace(/^Bash\((.*):\*\)$/, '$1 …').replace(/^Edit\((.*)\/\*\*\)$/, 'edits in $1/');

/** Who may answer the agent's request: the owner, and once teammates are trusted anyone; a plan only the owner. */
export const mayAnswer = (t: Pick<Thread, 'ownerId' | 'trusted'>, me: string | undefined, tool = '') => t.ownerId === me || (t.trusted && tool !== 'ExitPlanMode');

/** The input the owner may change before allowing a call: the command, or the new text of an edit. */
export const editable: Record<string, string | undefined> = { Bash: 'command', Edit: 'new_string', Write: 'content' };

/** The call's input with what the owner made of that part of it, as JSON; '' if they changed nothing. */
export function changedInput(tool: string, inputJson: string, text?: string) {
	const field = editable[tool];
	const input = JSON.parse(inputJson || '{}');
	return !field || text === undefined || text === input[field] ? '' : JSON.stringify({ ...input, [field]: text });
}
