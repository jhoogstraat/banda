import { use, useState } from 'react';
import { StyleSheet } from 'react-native';
import type { Step, Tool } from '@web/events.ts';
import { describe, diff, exitCode, inFull, input, lines, rel, summary, text } from '@web/tools.ts';
import { api } from '@/api/client';
import { EditLines, Output, Spinner } from '@/features/cards';
import { ErrorText, Hold, Icon, Markdown, Row, Tap, Text, touch, useCall, type SFSymbol } from '@/ui';
import { useOpen, useWorking } from './open';
import { Folded, Quiet } from './quiet';

const icons: Record<string, SFSymbol> = {
	Bash: 'terminal', Read: 'doc.text', Write: 'doc.badge.plus', Edit: 'pencil', MultiEdit: 'pencil', Grep: 'magnifyingglass', Glob: 'magnifyingglass',
	WebFetch: 'globe', WebSearch: 'globe', Task: 'cpu', Agent: 'cpu', TaskCreate: 'checklist', TaskUpdate: 'checklist'
};
// Their cards say the rest: these keep the plain look of an unknown tool in what they show.
const others: Record<string, SFSymbol> = { AskUserQuestion: 'questionmark.bubble', ExitPlanMode: 'list.clipboard' };

const Failed = ({ text }: { text?: string | number }) => (
	<>
		<Icon name="xmark.circle" size={13} tone="destructive" />
		{!!text && (
			<Text kind="foot" tone="destructive">
				{text}
			</Text>
		)}
	</>
);

/** What the agent did between two texts. More than one step folds into a "Used N tools" line that shows the latest one. */
export function Steps({ steps, id }: { steps: Step[]; id: number }) {
	const { title, latest, failed, running } = summary(steps);
	const runs = useWorking() && running;
	const all = steps.map((s, i) =>
		s.kind === 'tool' ? (
			<ToolCall key={i} tool={s} />
		) : (
			<Folded key={i} id={`${id}/${i}`} label="Thinking" head={<><Icon name="brain" size={14} tone="muted" /><Quiet text="Thinking" fill /></>}>
				<Markdown text={s.text} small />
			</Folded>
		)
	);
	if (steps.length === 1) return all;
	return (
		<Folded
			id={String(id)}
			label={[title, failed && `${failed} failed`, runs && 'running', latest.slice(0, 200)].filter(Boolean).join(', ')}
			head={
				<>
					<Quiet text={title} strong />
					{failed > 0 && <Failed text={failed} />}
					<Quiet text={latest} code fill />
					{runs && <Spinner />}
				</>
			}
		>
			{all}
		</Folded>
	);
}

function ToolCall({ tool }: { tool: Tool }) {
	const { name, id } = tool.call;
	const runs = useWorking() && !tool.result;
	const { label, detail, meta } = describe(tool);
	const code = name === 'Bash' ? exitCode(tool) : undefined;
	const end = code ? `exit ${code}` : '';
	const failed = !!tool.result?.isError;
	return (
		<Folded
			id={id}
			label={[label, detail.slice(0, 200), meta, runs ? 'running' : end || (failed && 'failed')].filter(Boolean).join(', ')}
			head={
				<>
					<Icon name={icons[name] ?? others[name] ?? 'wrench'} size={14} tone="muted" />
					{!!label && <Quiet text={label} strong />}
					<Quiet text={detail} code fill />
					{!!meta && (
						<Text kind="foot" tone="muted">
							{meta}
						</Text>
					)}
					{runs ? <Spinner /> : failed && <Failed text={end} />}
				</>
			}
		>
			<ToolBody tool={tool} />
		</Folded>
	);
}

/** What a call got and gave. */
function ToolBody({ tool: cut }: { tool: Tool }) {
	const threadId = useOpen().id;
	const hold = use(Hold);
	const { busy, error, run } = useCall();
	const [whole, setWhole] = useState<Pick<Tool, 'call' | 'result'>>();
	// The stream cuts large inputs and outputs; this loads both events in full.
	const loadAll = () => run(() => inFull(cut, async (seq) => (await api.history({ threadId, beforeSeq: seq + 1n, limit: 1, full: true })).events[0]), { then: (all) => (hold(), setWhole(all)) });

	// A result that came after the whole call was loaded may be cut again.
	const late = !!whole && !whole.result && !!cut.result;
	const tool = { ...cut, ...whole, result: whole?.result ?? cut.result };
	const { result } = tool;
	const { name } = tool.call;
	const args = input(tool);
	const failed = !!result?.isError;
	const edits = diff(tool);
	const path = rel(args.file_path ?? args.notebook_path);
	const line = Number(args.offset) || undefined;
	const full = !!whole;
	const output = result && <Output key={String(full)} lines={lines(result.output || (failed ? 'Error' : ''))} tone={failed ? 'destructive' : 'default'} full={full} />;
	return (
		<>
			{!!path && (
				<Tap href={{ pathname: '/t/[id]/file', params: { id: threadId, path, ...(line && { line: String(line) }) } }} hint="Opens the file">
					<Row style={styles.link}>
						<Text kind="code" numberOfLines={2} ellipsizeMode="head" fill style={styles.path}>
							{path}
							{line && `:${line}`}
						</Text>
						<Icon name="arrow.up.right" size={12} tone="muted" />
					</Row>
				</Tap>
			)}
			{cut.cut && (!whole || late) && (
				<Tap disabled={busy} onPress={loadAll} style={styles.link}>
					<Text kind="sub" tone="muted">
						{busy ? 'Loading…' : 'Cut at 4 KB · load all'}
					</Text>
				</Tap>
			)}
			<ErrorText text={error} />
			{name === 'Bash' ? (
				<Output key={String(full)} prompt={text(args.command)} lines={lines(result?.output)} full={full} end={result && `exit ${exitCode(tool)}`} />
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
			) : (
				<>
					{!(name in icons) && <Output lines={lines(JSON.stringify(args, null, 2))} />}
					{output}
				</>
			)}
		</>
	);
}

const styles = StyleSheet.create({ link: { minHeight: touch, justifyContent: 'center' }, path: { textDecorationLine: 'underline' } });
