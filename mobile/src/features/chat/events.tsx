import { router } from 'expo-router';
import { lineageVerb, lineText, loginNeeded } from '@web/chat-text.ts';
import type { Item } from '@web/events.ts';
import { forgeAction } from '@web/forge.ts';
import { ChecksState, PullState, Status } from '@web/gen/banda/v1/banda_pb.js';
import { changeText } from '@web/pullrequests.ts';
import { inbox, usePeople } from '@/state/inbox';
import { openHref } from '@/state/links';
import { useStore } from '@/state/store';
import { Button, Card, Markdown, StatusDot, type SFSymbol, type Tone } from '@/ui';
import { Divider, Line, Strong, type Link } from './lines';
import { useOpen, useOwner } from './open';

/** The events that are a line in the chat: what happened to the thread around the conversation. */
export function EventLine({ item }: { item: Item }) {
	const { id } = useOpen();
	const { name } = usePeople();
	switch (item.kind) {
		case 'turn':
			return <Divider text={lineText(item, name)} tone={item.turn.isError ? 'destructive' : 'muted'} link={item.diff && !item.turn.isError ? { title: 'View diff', run: () => router.push({ pathname: '/t/[id]/diff', params: { id } }) } : undefined} />;
		case 'push':
			return item.unavailable ? <NoPush text={item.text} /> : <Divider text={lineText(item, name)} tone={item.pushed ? 'muted' : 'warning'} />;
		case 'lineage': {
			const u = item.update;
			return (
				<Line icon="arrow.turn.down.right" mark={<StatusDot status={u.status} />} href={`/t/${u.threadId}`}>
					<Strong>{u.title}</Strong> {lineageVerb[u.status]}
					{u.status === Status.STARTING && item.actor !== 'agent' ? ` by ${name(item.actor)}` : ''}
					{u.text ? `: ${u.text}` : ''}
				</Line>
			);
		}
		case 'overlap': {
			const o = item.overlap;
			return (
				<Line icon="exclamationmark.triangle" iconTone="warning" href={`/t/${o.threadId}`}>
					Now overlaps with <Strong>{o.title || 'Untitled thread'}</Strong> by {name(o.ownerId)}: {o.paths.join(', ')}
				</Line>
			);
		}
		case 'pullRequest': {
			const p = item.changed.pullRequest!;
			const [icon, tone] = item.changed.change.startsWith('checks_') ? (p.checks === ChecksState.FAILING ? failing : passing) : (pulls[p.state] ?? opened);
			return (
				<Line icon={icon} iconTone={tone} href={`/t/${id}/pull`}>
					{changeText(item.changed, item.actor === 'system' ? '' : name(item.actor))}: <Strong>{p.title}</Strong>
				</Line>
			);
		}
		case 'port':
			return (
				<Line icon="macwindow" href={`/t/${id}/browser?port=${item.port.port}`} hint="Opens the preview">
					{item.port.process || 'Something'} is listening on :{item.port.port}
				</Line>
			);
		case 'fork': {
			const n = item.note;
			const here = n.threadId === id;
			return (
				<Line icon="arrow.triangle.branch" href={here ? undefined : `/t/${n.threadId}`}>
					{name(item.actor)} {!n.picked ? `forked this after turn ${n.turn}: ` : here ? 'picked this try.' : 'picked another try: '}
					{!here && <Strong>{n.title}</Strong>}
				</Line>
			);
		}
		case 'notice':
			return <Notice text={item.text} />;
		default:
			return <Divider text={lineText(item, name)} />;
	}
}

type Look = [SFSymbol, Tone];
const failing: Look = ['xmark.circle', 'destructive'];
const passing: Look = ['checkmark.circle', 'success'];
const opened: Look = ['arrow.triangle.pull', 'success'];
const pulls: Partial<Record<PullState, Look>> = {
	[PullState.DRAFT]: ['arrow.triangle.pull', 'muted'],
	[PullState.MERGED]: ['arrow.triangle.merge', 'default'],
	[PullState.CLOSED]: failing
};

/** Origin can't be pushed to. Only the owner can fix it, so only the owner is told. */
function NoPush({ text }: { text: string }) {
	if (!useOwner()) return null;
	const action = forgeAction(text);
	let link: Link | undefined;
	let says = text.replaceAll('`', '');
	if (action) {
		link = { title: action.label, run: () => void openHref(action.href) };
		// The button names the action, so the line needn't say where.
		says = says.replace(/https?:\/\/\S+\/installations\/new/, 'GitHub').replace(/ in Settings\b/i, '');
	} else if (text.includes('GIT_TOKEN')) {
		link = { title: 'Add GIT_TOKEN in Settings', run: () => void openHref('/settings?secret=GIT_TOKEN') };
		says = "This thread's work only lives in its environment: pushing to origin needs a GIT_TOKEN.";
	}
	return (
		<Line icon="icloud.slash" tone="warning" link={link}>
			{says}
		</Line>
	);
}

function Notice({ text }: { text: string }) {
	const owner = useOwner();
	const needsLogin = useStore(inbox, (s) => s.loginNeeded);
	// Workload identity refused for the owner (internal/api/identity.go): a calm line, as for a push that can't happen.
	if (text.startsWith('No identity tokens:'))
		return (
			<Line icon="key" tone="warning">
				{text}
			</Line>
		);
	// Claude Code summarized the conversation (cmd/runner/claude.go, compact_boundary): nothing to do.
	if (text.startsWith('Context compacted')) return <Line icon="arrow.down.right.and.arrow.up.left">{text}</Line>;
	const login = owner && loginNeeded(text);
	return (
		// Yellow while it still blocks me: an old notice stays in the chat after the login.
		<Card waiting={login && needsLogin}>
			<Markdown text={text} small />
			{login && <Button title="Log in to Claude Code" look={needsLogin ? 'attention' : 'soft'} wide onPress={() => router.push('/settings/claude' as never)} />}
		</Card>
	);
}
