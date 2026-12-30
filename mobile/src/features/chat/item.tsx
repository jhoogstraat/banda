import { memo, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { adopt } from '@web/compose.ts';
import type { Item } from '@web/events.ts';
import { Status } from '@web/gen/banda/v1/banda_pb.js';
import { api } from '@/api/client';
import { Bubble, RequestCard } from '@/features/cards';
import { usePeople } from '@/state/inbox';
import { useStore } from '@/state/store';
import { Button, color, ErrorText, gutter, haptic, Held, Markdown, radius, Row, SelectText, space, Text, useCall } from '@/ui';
import { toDraft } from './draft';
import { EventLine } from './events';
import type { FeedRow } from './feed-rows';
import { Handoff } from './handoff';
import { useOpen, useOwner } from './open';
import { Setup } from './setup';
import { Steps } from './tool';

/** One row of the feed. `flash` marks it briefly: a search led here. */
export const FeedItem = memo(function FeedItem({ row: { row, live }, flash }: { row: FeedRow; flash: boolean }) {
	const isNew = useStore(useOpen().state, (s) => s.newFrom === row.key);
	return (
		<View style={[styles.row, { paddingTop: spaceAbove(row) }]}>
			{isNew && <NewSince />}
			<View style={[styles.item, flash && styles.flash]}>
				<Content item={row} live={live} />
			</View>
		</View>
	);
});

/** People open a new exchange, what the agent does sits close to what it says. */
function spaceAbove(item: Item) {
	switch (item.kind) {
		case 'message':
		case 'request':
			return space.xl;
		case 'permission':
			return item.resolved ? space.xs : space.m;
		case 'steps':
		case 'lineageUpdate':
		case 'overlap':
		case 'pullRequestChanged':
		case 'portOpened':
		case 'forkNote':
			return space.xs;
		default:
			return space.m;
	}
}

function Content({ item, live }: { item: Item; live?: boolean }): ReactNode {
	switch (item.kind) {
		case 'message':
			return <Message item={item} />;
		case 'request':
		case 'permission':
			return <Request item={item} />;
		case 'text':
			return <AgentText text={item.text} live={live} />;
		case 'steps':
			return <Steps steps={item.steps} id={item.key} />;
		case 'setup':
			return <Setup steps={item.steps} id={item.key} />;
		case 'handoff':
			return <Handoff item={item} />;
		default:
			return <EventLine item={item} />;
	}
}

/** After a proposal went out: the second tap of a double tap must not send it again. */
const calm = 600;

function Message({ item }: { item: Extract<Item, { kind: 'message' }> }) {
	const { id, state } = useOpen();
	const owner = useOwner();
	const starting = useStore(state, (s) => s.thread?.status === Status.STARTING);
	const { users, me } = usePeople();
	const { busy, error, run } = useCall();
	if (!item.proposal || !owner) return <Bubble item={item} threadId={id} />;
	// As it is, as my own message. What I am writing stays.
	const send = () =>
		run(async () => {
			await api.sendMessage({ threadId: id, message: adopt(item, users, me?.id) });
			await new Promise((r) => setTimeout(r, calm));
		});
	return (
		<>
			<Bubble item={item} threadId={id} onDraft={() => toDraft(id, item)} onSend={send} sending={busy} canSend={!starting} />
			<ErrorText text={error} />
		</>
	);
}

function Request({ item }: { item: Extract<Item, { kind: 'request' | 'permission' }> }) {
	const open = useOpen();
	const thread = useStore(open.state, (s) => s.thread);
	return (
		<>
			{thread && <RequestCard item={item} thread={thread} />}
			{item.kind === 'request' && !item.resolved && <ApproveAll last={item.seq} />}
		</>
	);
}

/** Under the last of several turn requests: all of them at once. */
function ApproveAll({ last }: { last: bigint }) {
	const open = useOpen();
	const owner = useOwner();
	const waiting = useStore(open.state, (s) => s.rows.flatMap((i) => (i.kind === 'request' && !i.resolved ? [i.seq] : [])));
	const { busy, error, run } = useCall();
	if (!owner || waiting.length < 2 || waiting.at(-1) !== last) return null;
	// In the order they were posted; stops at the first that fails.
	const approve = async () => {
		for (const requestSeq of waiting) await api.resolveTurn({ threadId: open.id, requestSeq, approve: true });
	};
	return (
		<>
			<Button title={`Approve all (${waiting.length})`} icon="checkmark" wide busy={busy} onPress={() => run(approve)} style={styles.all} />
			<ErrorText text={error} />
		</>
	);
}

/** What the agent says: plain prose across the page. */
function AgentText({ text, live }: { text: string; live?: boolean }) {
	const [selecting, setSelecting] = useState(false);
	const copy = () => {
		Clipboard.setStringAsync(text);
		haptic.done();
	};
	return (
		<>
			<Held
				actions={
					live
						? []
						: [
								{ title: 'Copy', icon: 'doc.on.doc', run: copy },
								{ title: 'Select text', icon: 'selection.pin.in.out', run: () => setSelecting(true) }
							]
				}
			>
				<Markdown text={text} fixed live={live} />
			</Held>
			{selecting && <SelectText text={text} onClose={() => setSelecting(false)} />}
		</>
	);
}

const NewSince = () => (
	<Row gap={space.m} style={styles.since} accessible accessibilityLabel="New since you last looked">
		<View style={styles.rule} />
		<Text kind="foot" tone="info" weight="600">
			New since you last looked
		</Text>
		<View style={styles.rule} />
	</Row>
);

const styles = StyleSheet.create({
	row: { paddingHorizontal: gutter },
	item: { gap: space.s },
	flash: { backgroundColor: color.infoSoft, borderRadius: radius.m, borderCurve: 'continuous', margin: -space.s, padding: space.s },
	all: { marginTop: space.xs },
	since: { paddingBottom: space.m },
	rule: { flex: 1, height: 1, backgroundColor: color.infoSoft }
});
