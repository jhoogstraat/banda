import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { lineText, loginNeeded, mentionLine, noPush } from '@web/chat-text.ts';
import type { Item } from '@web/events.ts';
import { AutoPushState, ChecksState, PullState } from '@web/gen/banda/v1/banda_pb.js';
import { inbox, usePeople } from '@/state/inbox';
import { openHref } from '@/state/links';
import { useStore } from '@/state/store';
import { Button, Card, color, Column, hairline, Icon, Markdown, Row, space, StatusDot, Tap, Text, type SFSymbol, type Tone } from '@/ui';
import { useOpen, useOwner } from './open';

/** The events that are a line in the chat: what happened to the thread around the conversation. */
export function EventLine({ item }: { item: Item }) {
	const { id } = useOpen();
	const { name } = usePeople();
	const mention = mentionLine(item, name, id);
	if (mention) {
		const { before, subject, after, href } = mention;
		const [icon, tone] = lookOf(item);
		return (
			<Line icon={icon} iconTone={tone} mark={item.kind === 'lineageUpdate' && <StatusDot status={item.value.status} />} href={href}>
				{before}
				{!!subject && <Text kind="sub" weight="600">{subject}</Text>}
				{after}
			</Line>
		);
	}
	switch (item.kind) {
		case 'turn':
			return <Divider text={lineText(item, name)} tone={item.turn.isError ? 'destructive' : 'muted'} diff={item.diff && !item.turn.isError} />;
		case 'autoPush': {
			const { state, detail } = item.value;
			return state === AutoPushState.UNAVAILABLE ? <NoPush text={detail} /> : <Divider text={lineText(item, name)} tone={state === AutoPushState.PUSHED ? 'muted' : 'warning'} />;
		}
		case 'notice':
			return <Notice text={item.value.text} />;
	}
	return <Divider text={lineText(item, name)} />;
}

type Look = [SFSymbol, Tone?];
const failing: Look = ['xmark.circle', 'destructive'];
const pulls: Partial<Record<PullState, Look>> = {
	[PullState.DRAFT]: ['arrow.triangle.pull', 'muted'],
	[PullState.MERGED]: ['arrow.triangle.merge', 'default'],
	[PullState.CLOSED]: failing
};

function lookOf(item: Item): Look {
	switch (item.kind) {
		case 'overlap':
			return ['exclamationmark.triangle', 'warning'];
		case 'portOpened':
			return ['macwindow'];
		case 'forkNote':
			return ['arrow.triangle.branch'];
		case 'pullRequestChanged': {
			const p = item.value.pullRequest!;
			if (item.value.change.startsWith('checks_')) return p.checks === ChecksState.FAILING ? failing : ['checkmark.circle', 'success'];
			return pulls[p.state] ?? ['arrow.triangle.pull', 'success'];
		}
	}
	return ['arrow.turn.down.right'];
}

/** Origin can't be pushed to. Only the owner can fix it, so only the owner is told. */
function NoPush({ text }: { text: string }) {
	const { says, action } = noPush(text);
	if (!useOwner()) return null;
	return (
		<Line icon="icloud.slash" tone="warning" action={action && <Button title={action.label} small onPress={() => openHref(action.href)} style={styles.button} />}>
			{says}
		</Line>
	);
}

function Notice({ text }: { text: string }) {
	const login = useOwner() && loginNeeded(text);
	const needsLogin = useStore(inbox, (s) => s.loginNeeded);
	// Workload identity refused for the owner (internal/api/identity.go): a calm line, as for a push that can't happen.
	if (text.startsWith('No identity tokens:')) return <Line icon="key" tone="warning">{text}</Line>;
	// Claude Code summarized the conversation (cmd/runner/claude.go, compact_boundary): nothing to do.
	if (text.startsWith('Context compacted')) return <Line icon="arrow.down.right.and.arrow.up.left">{text}</Line>;
	return (
		// Yellow while it still blocks me: an old notice stays in the chat after the login.
		<Card waiting={login && needsLogin}>
			<Markdown text={text} small />
			{login && <Button title="Log in to Claude Code" look={needsLogin ? 'attention' : 'soft'} wide onPress={() => router.push('/settings/claude')} />}
		</Card>
	);
}

/** An event as one line across the chat, between rules, with the way to the changes a turn made. */
function Divider({ text, tone = 'muted', diff }: { text: string; tone?: Tone; diff?: boolean }) {
	const { id } = useOpen();
	return (
		<Row gap={space.m}>
			<View style={styles.rule} />
			<Row gap={space.m} wrap style={styles.words}>
				<Text kind="foot" tone={tone} center>
					{text}
				</Text>
				{diff && (
					<Tap href={{ pathname: '/t/[id]/diff', params: { id } }} accessibilityRole="button" hitSlop={13}>
						<Text kind="foot" weight="600" style={styles.link}>
							View diff
						</Text>
					</Tap>
				)}
			</Row>
			<View style={styles.rule} />
		</Row>
	);
}

type LineProps = { icon: SFSymbol; tone?: Tone; iconTone?: Tone; mark?: ReactNode; children: ReactNode; href?: string; action?: ReactNode };

/** An event as a quiet line behind its icon. `href` opens what it is about. */
const Line = ({ icon, tone = 'muted', iconTone = tone, mark, children, href, action }: LineProps) => (
	<Tap href={href as '/'} disabled={!href} accessibilityRole={href ? 'link' : 'text'} accessible={!action} hitSlop={{ top: 6, bottom: 6 }}>
		<Row top style={styles.line}>
			<Icon name={icon} size={14} tone={iconTone} style={styles.icon} />
			{mark && <View style={styles.mark}>{mark}</View>}
			<Column fill>
				<Text kind="sub" tone={tone}>
					{children}
				</Text>
				{action}
			</Column>
			{!!href && <Icon name="chevron.right" size={11} tone="muted" style={styles.icon} />}
		</Row>
	</Tap>
);

const styles = StyleSheet.create({
	rule: { flex: 1, minWidth: space.m, height: hairline, backgroundColor: color.border },
	words: { flexShrink: 1, rowGap: 0, justifyContent: 'center', maxWidth: '80%' },
	link: { textDecorationLine: 'underline' },
	line: { minHeight: 32, paddingVertical: 6 },
	icon: { width: 18, alignItems: 'center', paddingTop: 3 },
	mark: { paddingTop: 6 },
	button: { alignSelf: 'flex-start' }
});
