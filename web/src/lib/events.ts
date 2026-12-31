// A thread's events folded into what its page shows. Shared with the mobile app.
import type { Timestamp } from '@bufbuild/protobuf/wkt';
import {
	AutoPushState,
	SetupState,
	type AgentRetrying,
	type Event,
	type HandoffOffered,
	type HandoffResolved,
	type Live,
	type Message,
	type PermissionRequested,
	type PermissionResolved,
	type PlanItem,
	type SetupStep,
	type SlashCommand,
	type ToolCall,
	type ToolResult,
	type TurnEnded,
	type TurnRequestResolved
} from './gen/banda/v1/banda_pb.js';

// A subagent's (Task's) calls nest in `children`. `seq` and `resultSeq` are the events' seqs;
// `cut` says the stream cut a large input or output (History with `full` loads it).
export type Tool = { kind: 'tool'; call: ToolCall; result?: ToolResult; children: Tool[]; seq: bigint; resultSeq?: bigint; cut?: boolean };
// What the agent did between two texts: tool calls and thinking, shown folded.
export type Step = Tool | { kind: 'thinking'; text: string };

// Events that are a line of their own in the chat, kept as they came. Not here: a pull request that changed without
// anything notable, a second time that origin can't be pushed to, and bare model/effort switches: those show under the message
// that first runs on them (its `modelSwitch`). Of the agent settings only profile changes are a line.
const lines = [
	'agentSettings', 'autoPush', 'forkNote', 'lineageUpdate', 'modeChanged', 'notice', 'overlap', 'permissionModeChanged', 'permissionRevoked', 'portOpened',
	'pullRequestChanged', 'repoAdded', 'threadRenamed'
] as const;
type Line = { [C in (typeof lines)[number]]: { kind: C; value: Extract<Event['kind'], { case: C }>['value'] } }[(typeof lines)[number]];

type Post = Pick<Message, 'text' | 'review' | 'attachments' | 'proposal' | 'teamOnly' | 'modelSwitch'>;
type Answered<T> = T & { by: string };

// `seq`, `actor` and `time` are those of the event that started the item, and `key` is that seq: stable when older
// history is loaded. An item is replaced when it changes, never changed itself: who holds one can compare by identity.
export type Item = { key: number; seq: bigint; actor: string; time?: Timestamp } & (
	| ({ kind: 'message' } & Post)
	// A teammate's turn request; `resolved` (by the owner) once approved or declined.
	| ({ kind: 'request'; resolved?: Answered<TurnRequestResolved> } & Post)
	| { kind: 'text'; text: string }
	| { kind: 'steps'; steps: Step[] }
	// The agent asks before a tool call. `votes` are teammates' latest votes on a question (AskUserQuestion), by user.
	| { kind: 'permission'; req: PermissionRequested; resolved?: Answered<PermissionResolved>; votes: Record<string, Record<string, string>> }
	// `diff`: the turn changed the diff.
	| { kind: 'turn'; turn: TurnEnded; diff: boolean }
	// The owner offered the thread to a teammate; `resolved` once accepted, declined or cancelled.
	| { kind: 'handoff'; offer: HandoffOffered; resolved?: Answered<HandoffResolved> }
	| { kind: 'setup'; steps: SetupStep[] }
	| Line
);
export type ItemOf<K extends Item['kind']> = Extract<Item, { kind: K }>;

// Each field is replaced when it changes, so a view can compare them.
export type Chat = {
	items: Item[];
	// The latest task list and the slash commands Claude Code offers.
	plan: PlanItem[];
	commands: SlashCommand[];
	// The oldest and the latest stored event loaded: history starts at 1, and a stream resumes after `seq`.
	oldest: bigint;
	seq: bigint;
	// The stored events behind all of this, to fold them again after older ones.
	events: Event[];
	// The diff changed since the last turn ended.
	diffAhead: boolean;

	// The rest is of the moment and never stored.
	// The live assistant bubble: deltas append, the next agentText replaces it.
	streaming: string;
	// Claude Code is retrying a failed request, until the agent's next output.
	retry?: AgentRetrying;
	// Who watches the thread, and how its environment is. Not set until the first replay is over: it follows that.
	live?: Live;
	// When each person last typed (Date.now()), until they post.
	typing: Record<string, number>;
};

export const newChat = (): Chat => ({ items: [], plan: [], commands: [], oldest: 0n, seq: 0n, events: [], diffAhead: false, streaming: '', typing: {} });

// People who typed in the last `ms`, oldest first.
export const typingNow = (chat: Pick<Chat, 'typing'>, now: number, ms = 5000) =>
	Object.entries(chat.typing)
		.filter(([, t]) => now - t < ms)
		.sort(([, a], [, b]) => a - b)
		.map(([actor]) => actor);

// The index of the item that shows stored event `seq` (a tool call's group, say), or -1 if it isn't loaded:
// not arrived yet, or in older history.
export const itemAt = (chat: Chat, seq: bigint) => (seq > chat.seq ? -1 : chat.items.findLastIndex((i) => i.seq <= seq));

/** `list` with its entry `n` replaced. */
function replaced<T>(list: T[], n: number, entry: T) {
	const copy = list.slice();
	copy[n] = entry;
	return copy;
}

/** Changes the latest item of a kind that passes `test`. Without one it is in older history: `older` folds again. */
function change<K extends Item['kind']>(chat: Chat, kind: K, test: (i: ItemOf<K>) => boolean, by: (i: ItemOf<K>) => Partial<ItemOf<K>>) {
	const n = chat.items.findLastIndex((i) => i.kind === kind && test(i as ItemOf<K>));
	if (n >= 0) chat.items = replaced(chat.items, n, { ...chat.items[n], ...by(chat.items[n] as ItemOf<K>) } as Item);
}

/** The steps with call `id` changed, at any depth; undefined when it isn't among them. */
function changeCall<S extends Step>(steps: S[], id: string, by: (t: Tool) => Partial<Tool>): S[] | undefined {
	for (let n = steps.length - 1; n >= 0; n--) {
		const s = steps[n];
		if (s.kind !== 'tool') continue;
		if (s.call.id === id) return replaced(steps, n, { ...s, ...by(s) });
		const children = changeCall(s.children, id, by);
		if (children) return replaced(steps, n, { ...s, children });
	}
}

function changeTool(chat: Chat, id: string, by: (t: Tool) => Partial<Tool>) {
	let steps: Step[] | undefined;
	change(chat, 'steps', (i) => !!(steps = changeCall(i.steps, id, by)), () => ({ steps }));
}

/** Whether the agent may have changed files: a thread without a repository has no diff to say so, only the end of a turn. */
export const filesChanged = ({ kind }: Event, repoUrl?: string) => kind.case === 'diffChanged' || (kind.case === 'turnEnded' && !repoUrl);

export function apply(chat: Chat, e: Event) {
	const k = e.kind;
	const agent = e.actor === 'agent';
	if (e.seq) chat.events.push(e);
	if (k.case === 'planChanged') chat.plan = k.value.items;
	if (k.case === 'slashCommands') chat.commands = k.value.commands;
	if (e.context) return; // the plan and commands from before a tail; they belong to older history
	chat.oldest ||= e.seq;
	if (e.seq > chat.seq) chat.seq = e.seq;
	// Any output means the retry worked. The push after the turn before isn't: it reports whenever it is done.
	if (agent && k.case !== 'autoPush') chat.retry = k.case === 'agentRetrying' ? k.value : undefined;

	type Shown = Item extends infer I ? (I extends Item ? Omit<I, 'key' | 'seq' | 'actor' | 'time'> : never) : never;
	const add = (item: Shown) => (chat.items = [...chat.items, { key: Number(e.seq), seq: e.seq, actor: e.actor, time: e.time, ...item } as Item]);
	const post = (m?: Message): Post => {
		const { [e.actor]: _, ...typing } = chat.typing;
		chat.typing = typing;
		return { text: m?.text ?? '', review: m?.review ?? [], attachments: m?.attachments ?? [], proposal: !!m?.proposal, teamOnly: !!m?.teamOnly, modelSwitch: m?.modelSwitch };
	};
	// Joins the last item if it is a group of steps, else starts one.
	const step = (s: Step) => {
		const last = chat.items.at(-1);
		if (last?.kind === 'steps') chat.items = replaced(chat.items, chat.items.length - 1, { ...last, steps: [...last.steps, s] });
		else add({ kind: 'steps', steps: [s] });
	};

	switch (k.case) {
		case 'message':
			add({ kind: 'message', ...post(k.value) });
			break;
		case 'turnRequest':
			add({ kind: 'request', ...post(k.value.message) });
			break;
		case 'turnRequestResolved':
			change(chat, 'request', (i) => i.seq === k.value.requestSeq, () => ({ resolved: { ...k.value, by: e.actor } }));
			break;
		case 'handoffOffered':
			add({ kind: 'handoff', offer: k.value });
			break;
		case 'handoffResolved':
			change(chat, 'handoff', (i) => i.seq === k.value.offerSeq, () => ({ resolved: { ...k.value, by: e.actor } }));
			break;
		case 'permissionRequested':
			add({ kind: 'permission', req: k.value, votes: {} });
			break;
		case 'permissionResolved':
			change(chat, 'permission', (i) => i.req.id === k.value.id, () => ({ resolved: { ...k.value, by: e.actor } }));
			break;
		case 'permissionVoted':
			change(chat, 'permission', (i) => i.req.id === k.value.id, (i) => {
				const { [e.actor]: _, ...votes } = i.votes;
				return { votes: Object.keys(k.value.answers).length ? { ...votes, [e.actor]: k.value.answers } : votes };
			});
			break;
		case 'agentTextDelta':
			chat.streaming += k.value.text;
			break;
		case 'agentText':
			chat.streaming = '';
			add({ kind: 'text', text: k.value.text });
			break;
		case 'agentThinking':
			step({ kind: 'thinking', text: k.value.text });
			break;
		case 'toolCall': {
			const tool: Tool = { kind: 'tool', call: k.value, children: [], seq: e.seq, cut: e.truncated };
			if (k.value.parentToolCallId) changeTool(chat, k.value.parentToolCallId, (t) => ({ children: [...t.children, tool] }));
			else step(tool);
			break;
		}
		case 'toolResult':
			changeTool(chat, k.value.toolCallId, (t) => ({ result: k.value, resultSeq: e.seq, cut: t.cut || e.truncated }));
			break;
		case 'diffChanged': {
			// The runner reports a turn's diff right before its end; history from before 2026-10-23 has it right after.
			const last = chat.items.at(-1);
			if (last?.kind === 'turn') chat.items = replaced(chat.items, chat.items.length - 1, { ...last, diff: true });
			else chat.diffAhead = true;
			break;
		}
		case 'turnEnded':
			chat.streaming = '';
			add({ kind: 'turn', turn: k.value, diff: chat.diffAhead });
			chat.diffAhead = false;
			break;
		case 'setupStep': {
			// A checklist: a step joins the last item's checklist, or replaces its running step with the same id.
			// A step that already finished there means setup runs again (resume, retry): a new checklist starts.
			const last = chat.items.at(-1);
			const was = last?.kind === 'setup' ? last.steps.findIndex((s) => s.id === k.value.id) : -1;
			if (last?.kind !== 'setup' || (was >= 0 && last.steps[was].state !== SetupState.RUNNING)) add({ kind: 'setup', steps: [k.value] });
			else chat.items = replaced(chat.items, chat.items.length - 1, { ...last, steps: replaced(last.steps, was < 0 ? last.steps.length : was, k.value) });
			break;
		}
		case 'live':
			chat.live = k.value;
			break;
		case 'typing':
			chat.typing = { ...chat.typing, [e.actor]: Date.now() };
			break;
		case 'agentSettings':
			// A new model or thinking level is no line: the next message says it (`modelSwitch`). A new profile is one.
			if (k.value.profile) add({ kind: k.case, value: k.value });
			break;
		case 'pullRequestChanged':
			if (k.value.change) add({ kind: k.case, value: k.value }); // else it only says to load it again
			break;
		case 'autoPush': {
			// A runner says it on every start; the chat once.
			const unavailable = (i: Item) => i.kind === 'autoPush' && i.value.state === AutoPushState.UNAVAILABLE;
			if (k.value.state !== AutoPushState.UNAVAILABLE || !chat.items.some(unavailable)) add({ kind: k.case, value: k.value });
			break;
		}
		default:
			if ((lines as readonly unknown[]).includes(k.case)) add({ kind: k.case, value: k.value } as Line);
	}
}

/** Whether two items show the same: they were folded from the same events, whose parts compare by identity. */
const same = (a: unknown, b: unknown): boolean => {
	if (a === b) return true;
	if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
	const [x, y] = [Object.entries(a), Object.entries(b)];
	return x.length === y.length && x.every(([k, v]) => same(v, (b as Record<string, unknown>)[k]));
};

// Adds older history, the events right before the oldest loaded one, by folding everything again: a group split by the
// page edge joins, and what waited for a call or a request in the older page finds it. An item that shows the same as
// before stays the same object.
export function older(chat: Chat, events: Event[]) {
	const all = newChat();
	for (const e of [...events, ...chat.events]) apply(all, e);
	const before = new Map(chat.items.map((i) => [i.key, i]));
	const items = all.items.map((i) => (same(i, before.get(i.key)) ? before.get(i.key)! : i));
	Object.assign(chat, { items, plan: all.plan, commands: all.commands, events: all.events, oldest: events[0]?.seq ?? 1n });
}
