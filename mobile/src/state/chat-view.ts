import type { Chat, Item, Step, Tool } from '@web/events.ts';

// events.ts changes a chat in place. React needs to see what changed: every item gets a wrapper that stays the same
// object while the item reads the same, so a memoized row renders again only when its own content did. An item that
// can change is a copy in there, new with every change: the React Compiler caches what is read from an object for as
// long as it is the same one.
export type Row = { key: number; item: Item; rev: string };

const tool = (t: Tool): string => `${t.call.id}${t.result ? (t.resultSeq ?? 'r') : ''}${t.cut ? 'c' : ''}${t.children.length ? `(${t.children.map(tool).join()})` : ''}`;
const step = (s: Step) => (s.kind === 'tool' ? tool(s) : `t${s.text.length}`);

/** Everything in an item that events can still change, as a string. */
export function revision(i: Item): string {
	switch (i.kind) {
		case 'steps':
			return i.steps.map(step).join();
		case 'request':
			return i.resolved ? `r${i.resolved.approved}` : '';
		case 'handoff':
			return i.resolved ? 'r' : '';
		case 'permission':
			return `${tool(i.tool)}|${i.resolved ? 'r' : ''}|${JSON.stringify(i.votes)}`;
		case 'turn':
			return i.diff ? 'd' : '';
		case 'setup':
			return i.steps.map((s) => `${s.id}${s.state}${s.output.length}`).join();
		default:
			return '';
	}
}

// The latest copy of each tool, so a call that didn't change is the same object in every copy of its group.
const copies = new WeakMap<Tool, { rev: string; copy: Tool }>();
function toolCopy(t: Tool): Tool {
	const rev = tool(t);
	const was = copies.get(t);
	if (was?.rev === rev) return was.copy;
	const copy = { ...t, children: t.children.map(toolCopy) };
	copies.set(t, { rev, copy });
	return copy;
}

function copyOf(i: Item): Item {
	switch (i.kind) {
		case 'steps':
			return { ...i, steps: i.steps.map((s) => (s.kind === 'tool' ? toolCopy(s) : s)) };
		case 'permission':
			return { ...i, tool: toolCopy(i.tool), votes: { ...i.votes } };
		case 'setup':
			return { ...i, steps: [...i.steps] };
		case 'request':
		case 'handoff':
		case 'turn':
			return { ...i };
		default:
			return i; // nothing changes in it
	}
}

/** Wraps the chat's items, reusing the wrappers of `prev` for those that read the same. */
export function rows(chat: Chat, prev: Row[]): Row[] {
	const old = new Map(prev.map((r) => [r.key, r]));
	let changed = prev.length !== chat.items.length;
	const next = chat.items.map((item, n) => {
		const rev = revision(item);
		const was = old.get(item.key);
		const row = was?.rev === rev ? was : { key: item.key, item: copyOf(item), rev };
		changed ||= prev[n] !== row;
		return row;
	});
	return changed ? next : prev;
}
