import { memo, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import type { Item } from '@web/events.ts';
import { api } from '@/api/client';
import { Bubble, RequestCard } from '@/features/cards';
import { useStore } from '@/state/store';
import { Button, color, gutter, haptic, Held, Markdown, radius, SelectText, space, Text } from '@/ui';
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
		<View style={[styles.row, { paddingTop: spaceAbove(row.item) }]}>
			{isNew && <NewSince />}
			<View style={[styles.item, flash && styles.flash]}>
				<Content item={row.item} live={live} />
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
		case 'lineage':
		case 'overlap':
		case 'pullRequest':
		case 'port':
		case 'fork':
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

function Message({ item }: { item: Extract<Item, { kind: 'message' }> }) {
	const { id } = useOpen();
	const owner = useOwner();
	return <Bubble item={item} threadId={id} onDraft={item.proposal && owner ? () => toDraft(id, item) : undefined} />;
}

function Request({ item }: { item: Extract<Item, { kind: 'request' | 'permission' }> }) {
	const open = useOpen();
	const thread = useStore(open.state, (s) => s.thread);
	return (
		<>
			{thread && <RequestCard item={item} thread={thread} act={open.act} />}
			{item.kind === 'request' && !item.resolved && <ApproveAll last={item.seq} />}
		</>
	);
}

/** Under the last of several turn requests: all of them at once. */
function ApproveAll({ last }: { last: bigint }) {
	const open = useOpen();
	const owner = useOwner();
	const waiting = useStore(open.state, (s) => s.rows.flatMap(({ item: i }) => (i.kind === 'request' && !i.resolved ? [i.seq] : [])));
	const [busy, setBusy] = useState(false);
	if (!owner || waiting.length < 2 || waiting.at(-1) !== last) return null;
	// In the order they were posted; stops at the first that fails.
	async function approve() {
		setBusy(true);
		let ok = true;
		for (const requestSeq of waiting) if (!(ok = await open.act(api.resolveTurn({ threadId: open.id, requestSeq, approve: true })))) break;
		if (ok) haptic.done();
		else haptic.failed();
		setBusy(false);
	}
	return <Button title={`Approve all (${waiting.length})`} icon="checkmark" wide busy={busy} onPress={approve} style={styles.all} />;
}

const fixed = { fixed: true };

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
				<Markdown text={text} extra={fixed} live={live} />
			</Held>
			{selecting && <SelectText text={text} onClose={() => setSelecting(false)} />}
		</>
	);
}

const NewSince = () => (
	<View style={styles.since} accessible accessibilityLabel="New since you last looked">
		<View style={styles.rule} />
		<Text kind="foot" tone="info" weight="600">
			New since you last looked
		</Text>
		<View style={styles.rule} />
	</View>
);

const styles = StyleSheet.create({
	row: { paddingHorizontal: gutter },
	item: { gap: space.s },
	flash: { backgroundColor: color.infoSoft, borderRadius: radius.m, borderCurve: 'continuous', margin: -space.s, padding: space.s },
	all: { marginTop: space.xs },
	since: { flexDirection: 'row', alignItems: 'center', gap: space.m, paddingBottom: space.m },
	rule: { flex: 1, height: 1, backgroundColor: color.infoSoft }
});
