import type { ItemOf, Step, Tool } from './events.ts';
import type { Event } from './gen/banda/v1/banda_pb.js';

/** The call a permission request is about, with its whole input: the stream cuts long strings of the tool call itself, and who answers must see all of what runs. */
export const asked = ({ req, resolved }: Pick<ItemOf<'permission'>, 'req' | 'resolved'>) => ({
	call: { name: req.toolName, inputJson: resolved?.updatedInputJson || req.inputJson }
});
type Call = { call: Pick<Tool['call'], 'name' | 'inputJson'> };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function input(tool: Call): Record<string, any> {
	try {
		const v = JSON.parse(tool.call.inputJson);
		return v && typeof v === 'object' ? v : {};
	} catch {
		return {};
	}
}

/** An argument as text: the agent, or a tool of an MCP server, may put anything where a string is expected. */
export const text = (v: unknown): string => (typeof v === 'string' ? v : v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

// Paths relative to the checkout (the runner's ~/work).
export const rel = (p?: unknown) => text(p).replace(/^\/home\/banda\/work\//, '');
export const lines = (s?: unknown) => (text(s) ? text(s).replace(/\n$/, '').split('\n') : []);
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Bash reports a non-zero exit as an error result starting with "Exit code N".
export const exitCode = (tool: Tool) =>
	tool.result ? (tool.result.isError ? Number(/^Exit code (\d+)/.exec(tool.result.output)?.[1] ?? 1) : 0) : undefined;

// Unified lines for an edit: the common head and tail of old and new are context.
function hunk(a: unknown, b: unknown) {
	const x = lines(a),
		y = lines(b);
	let p = 0;
	while (p < x.length && p < y.length && x[p] === y[p]) p++;
	let s = 0;
	while (s < x.length - p && s < y.length - p && x[x.length - 1 - s] === y[y.length - 1 - s]) s++;
	return [
		...x.slice(0, p).map((l) => ' ' + l),
		...x.slice(p, x.length - s).map((l) => '-' + l),
		...y.slice(p, y.length - s).map((l) => '+' + l),
		...x.slice(x.length - s).map((l) => ' ' + l)
	];
}

// The diff an Edit, MultiEdit or Write makes, or undefined for other tools.
export function diff(tool: Call): string[] | undefined {
	const i = input(tool);
	const edits =
		tool.call.name === 'Write'
			? [{ old_string: '', new_string: i.content }]
			: tool.call.name === 'MultiEdit'
				? (Array.isArray(i.edits) ? i.edits : [])
				: tool.call.name === 'Edit'
					? [i]
					: undefined;
	return edits?.flatMap((e, n) => [...(n ? ['@@'] : []), ...hunk(e?.old_string, e?.new_string)]);
}

// How many matches a Grep or Glob found, from its text output.
function matches(tool: Tool) {
	const out = tool.result?.output ?? '';
	const found = /^Found (\d+)/.exec(out);
	if (found) return Number(found[1]);
	return /^No (files|matches) found/.test(out) ? 0 : lines(out).filter(Boolean).length;
}

// One line about a call: a label, its most telling argument, and a short fact about the result.
export function describe(tool: Tool): { label: string; detail: string; meta: string } {
	const i = input(tool);
	const r = tool.result;
	switch (tool.call.name) {
		case 'Bash':
			return { label: '', detail: `$ ${text(i.command)}`, meta: '' };
		case 'Edit':
		case 'MultiEdit':
		case 'Write': {
			const d = diff(tool) ?? [];
			const add = d.filter((l) => l[0] === '+').length;
			const del = d.filter((l) => l[0] === '-').length;
			return { label: tool.call.name, detail: rel(i.file_path), meta: `+${add} −${del}` };
		}
		case 'Read':
			return {
				label: 'Read',
				detail: rel(i.file_path) + (i.offset ? `:${text(i.offset)}` : ''),
				meta: r && !r.isError ? plural(lines(r.output).length, 'line') : ''
			};
		case 'Grep':
		case 'Glob':
			return {
				label: tool.call.name,
				detail: text(i.pattern) + (i.path ? ` in ${rel(i.path)}` : ''),
				meta: r && !r.isError ? plural(matches(tool), tool.call.name === 'Glob' || !i.output_mode || i.output_mode === 'files_with_matches' ? 'file' : 'match') : ''
			};
		case 'ExitPlanMode':
			return { label: 'Plan', detail: '', meta: '' };
		case 'AskUserQuestion':
			return { label: 'Question', detail: '', meta: '' };
		case 'WebFetch':
			return { label: 'Fetch', detail: text(i.url), meta: '' };
		case 'WebSearch':
			return { label: 'Search', detail: text(i.query), meta: '' };
		case 'Task':
		case 'Agent': {
			const last = tool.children.at(-1);
			const now = last && !r ? describe(last) : undefined;
			return {
				label: text(i.description) || 'Subagent',
				detail: now ? `${now.label} ${now.detail}`.trim() : text(i.subagent_type),
				meta: tool.children.length ? plural(tool.children.length, 'tool') : ''
			};
		}
		// The task tools change the plan one task at a time; the plan above the composer shows all of it.
		case 'TaskCreate':
			return { label: 'Plan', detail: `Add “${text(i.subject)}”`, meta: '' };
		case 'TaskUpdate':
			return { label: 'Plan', detail: `#${text(i.taskId)} ${(text(i.status) || 'updated').replace('_', ' ')}`, meta: '' };
	}
	return {
		label: tool.call.name,
		detail: text(i.file_path ?? i.command ?? i.pattern ?? i.url ?? i.query ?? i.path ?? i.description),
		meta: ''
	};
}

/** Several steps in a row as one line: how many tools, the latest one, how many failed and whether one still runs. */
export function summary(steps: Step[]) {
	const tools = steps.filter((s): s is Tool => s.kind === 'tool');
	const last = tools.at(-1);
	const { label, detail } = last ? describe(last) : { label: '', detail: '' };
	return {
		title: last ? `Used ${plural(tools.length, 'tool')}` : 'Thought',
		latest: `${label} ${detail}`.trim(),
		failed: tools.filter((t) => t.result?.isError).length,
		running: tools.some((t) => !t.result)
	};
}

/** A call and its result as they were: the stream cuts long ones. `event` loads one in full. */
export async function inFull(tool: Tool, event: (seq: bigint) => Promise<Event | undefined>): Promise<Pick<Tool, 'call' | 'result'>> {
	const [call, result] = await Promise.all([tool.seq, tool.resultSeq].map((seq) => (seq ? event(seq) : undefined)));
	return {
		call: call?.kind.case === 'toolCall' ? call.kind.value : tool.call,
		result: result?.kind.case === 'toolResult' ? result.kind.value : tool.result
	};
}
