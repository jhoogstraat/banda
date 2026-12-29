import { use, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import type { Step, Tool } from '@web/events.ts';
import { describe, diff, exitCode, input, lines, plural, rel, text } from '@web/tools.ts';
import { api } from '@/api/client';
import { errorText } from '@/api/error';
import { EditLines, Hold, Output } from '@/features/cards';
import { ErrorText, Icon, Markdown, space, Text, touch, type SFSymbol } from '@/ui';
import { Fold, Quiet, Spinner } from './fold';
import { useOpen, useWorking } from './open';

const icons: Record<string, SFSymbol> = {
	Bash: 'terminal', Read: 'doc.text', Write: 'doc.badge.plus', Edit: 'pencil', MultiEdit: 'pencil', Grep: 'magnifyingglass', Glob: 'magnifyingglass',
	WebFetch: 'globe', WebSearch: 'globe', Task: 'cpu', Agent: 'cpu', TaskCreate: 'checklist', TaskUpdate: 'checklist'
};
// Their cards say the rest: these keep the plain look of an unknown tool in what they show.
const others: Record<string, SFSymbol> = { AskUserQuestion: 'questionmark.bubble', ExitPlanMode: 'list.clipboard' };

/** What the agent did between two texts. More than one step folds into a "Used N tools" line that shows the latest one. */
export function Steps({ steps, id }: { steps: Step[]; id: number }) {
	const working = useWorking();
	const tools = steps.filter((s): s is Tool => s.kind === 'tool');
	if (steps.length === 1) return <StepRow step={steps[0]} id={`${id}/0`} />;
	const errors = tools.filter((t) => t.result?.isError).length;
	const last = tools.at(-1);
	const now = last && describe(last);
	const title = tools.length ? `Used ${plural(tools.length, 'tool')}` : 'Thought';
	const latest = now ? `${now.label} ${now.detail}`.trim() : '';
	const running = working && tools.some((t) => !t.result);
	return (
		<Fold
			id={String(id)}
			label={[title, errors && `${errors} failed`, running && 'running', latest.slice(0, 200)].filter(Boolean).join(', ')}
			head={
				<>
					<Quiet text={title} strong />
					{errors > 0 && (
						<>
							<Icon name="xmark.circle" size={13} tone="destructive" />
							<Text kind="foot" tone="destructive">
								{errors}
							</Text>
						</>
					)}
					<Quiet text={latest} code fill />
					{running && <Spinner />}
				</>
			}
		>
			{steps.map((s, i) => (
				<StepRow key={i} step={s} id={`${id}/${i}`} />
			))}
		</Fold>
	);
}

function StepRow({ step, id }: { step: Step; id: string }) {
	if (step.kind === 'tool') return <ToolCall tool={step} />;
	return (
		<Fold
			id={id}
			label="Thinking"
			head={
				<>
					<Icon name="brain" size={14} tone="muted" />
					<Quiet text="Thinking" fill />
				</>
			}
		>
			<Markdown text={step.text} small />
		</Fold>
	);
}

function ToolCall({ tool }: { tool: Tool }) {
	const { name } = tool.call;
	const { result } = tool;
	const running = useWorking() && !result;
	const head = describe(tool);
	const code = name === 'Bash' ? exitCode(tool) : undefined;
	const end = code ? `exit ${code}` : '';
	return (
		<Fold
			id={tool.call.id}
			label={[head.label, head.detail?.slice(0, 200), head.meta, running ? 'running' : end || (result?.isError && 'failed')].filter(Boolean).join(', ')}
			head={
				<>
					<Icon name={icons[name] ?? others[name] ?? 'wrench'} size={14} tone="muted" />
					{!!head.label && <Quiet text={head.label} strong />}
					<Quiet text={head.detail} code fill />
					{!!head.meta && (
						<Text kind="foot" tone="muted">
							{head.meta}
						</Text>
					)}
					{running ? (
						<Spinner />
					) : end ? (
						<Text kind="foot" tone="destructive">
							{end}
						</Text>
					) : (
						result?.isError && <Icon name="xmark.circle" size={13} tone="destructive" />
					)}
				</>
			}
		>
			<ToolBody tool={tool} />
		</Fold>
	);
}

/** What a call got and gave. */
function ToolBody({ tool: cut }: { tool: Tool }) {
	const open = useOpen();
	const hold = use(Hold);
	const [whole, setWhole] = useState<Pick<Tool, 'call' | 'result'>>();
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState('');

	// The stream cuts large inputs and outputs; this loads both events in full.
	async function loadAll() {
		setLoading(true);
		setError('');
		try {
			const all = await inFull(open.id, cut);
			hold();
			setWhole(all);
		} catch (e) {
			setError(errorText(e));
		}
		setLoading(false);
	}

	// A result that came after the whole call was loaded may be cut again.
	const late = !!whole && !whole.result && !!cut.result;
	const tool = { ...cut, ...whole, result: whole?.result ?? cut.result };
	const { call, result } = tool;
	const { name } = call;
	const args = input(tool);
	const failed = !!result?.isError;
	const edits = diff(tool);
	const path = text(args.file_path ?? args.notebook_path);
	const code = name === 'Bash' ? exitCode(tool) : undefined;
	const full = !!whole;
	const output = result && <Output key={String(full)} lines={lines(result.output || (failed ? 'Error' : ''))} tone={failed ? 'destructive' : 'default'} full={full} />;
	return (
		<>
			{!!path && <FileLink path={rel(path)} line={Number(args.offset) || undefined} />}
			{cut.cut && (!whole || late) && (
				<Pressable accessibilityRole="button" disabled={loading} onPress={loadAll} style={styles.link}>
					<Text kind="sub" tone="muted">
						{loading ? 'Loading…' : 'Cut at 4 KB · load all'}
					</Text>
				</Pressable>
			)}
			<ErrorText text={error} />
			{name === 'Bash' ? (
				<Output key={String(full)} prompt={text(args.command)} lines={lines(result?.output)} full={full} end={code === undefined ? undefined : `exit ${code}`} />
			) : edits ? (
				<>
					<EditLines key={String(full)} lines={edits} full={full} />
					{failed && output}
				</>
			) : name === 'Task' || name === 'Agent' ? (
				<>
					{tool.children.map((child) => (
						<ToolCall key={child.call.id} tool={child} />
					))}
					{result && <Markdown text={result.output} small />}
				</>
			) : name in icons ? (
				output
			) : (
				<>
					<Output lines={lines(JSON.stringify(args, null, 2))} />
					{output}
				</>
			)}
		</>
	);
}

async function inFull(threadId: string, tool: Tool) {
	const whole: Pick<Tool, 'call' | 'result'> = { call: tool.call, result: tool.result };
	for (const seq of [tool.seq, tool.resultSeq]) {
		if (!seq) continue;
		const [e] = (await api.history({ threadId, beforeSeq: seq + 1n, limit: 1, full: true })).events;
		if (e?.kind.case === 'toolCall') whole.call = e.kind.value;
		if (e?.kind.case === 'toolResult') whole.result = e.kind.value;
	}
	return whole;
}

function FileLink({ path, line }: { path: string; line?: number }) {
	const { id } = useOpen();
	return (
		<Pressable
			accessibilityRole="link"
			accessibilityHint="Opens the file"
			onPress={() => router.push({ pathname: '/t/[id]/file', params: { id, path, ...(line && { line: String(line) }) } })}
			style={({ pressed }) => [styles.link, styles.file, pressed && { opacity: 0.6 }]}
		>
			<Text kind="code" numberOfLines={2} ellipsizeMode="head" style={styles.path}>
				{path}
				{line ? `:${line}` : ''}
			</Text>
			<Icon name="arrow.up.right" size={12} tone="muted" />
		</Pressable>
	);
}

const styles = StyleSheet.create({
	link: { minHeight: touch, justifyContent: 'center' },
	file: { flexDirection: 'row', alignItems: 'center', gap: space.s },
	path: { flex: 1, textDecorationLine: 'underline' }
});
