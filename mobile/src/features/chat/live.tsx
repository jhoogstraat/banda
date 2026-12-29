import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Status } from '@web/gen/banda/v1/banda_pb.js';
import { api } from '@/api/client';
import { Spinner } from '@/features/cards';
import { usePeople } from '@/state/inbox';
import { useStore } from '@/state/store';
import { Avatar, Button, Card, color, Column, ErrorText, gutter, Icon, Row, space, Text, useCall } from '@/ui';
import { useOpen, useOwner } from './open';
import { Plan } from './plan';
import { Stopped } from './stopped';

/** Under the last row: how the environment is, what the agent is doing right now, its plan, and who else is here. */
export const Live = () => (
	<Column style={styles.live}>
		<Environment />
		<Now />
		<Plan />
	</Column>
);

function Environment() {
	const { id, state } = useOpen();
	const owner = useOwner();
	const { status, deleted, branch, waiting, empty } = useStore(state, ({ thread: t, live, ready, rows }) => ({
		status: t?.status,
		deleted: t?.environmentDeleted,
		branch: t?.branch,
		waiting: live?.waiting,
		empty: ready && !rows.length
	}));
	const { busy, error, run } = useCall();
	switch (status) {
		case Status.STARTING:
			return (
				// What Kubernetes says the start waits on; a start that can't succeed turns errored.
				<View accessibilityLiveRegion="polite">
					<Line mark={<Spinner />}>Starting environment…</Line>
					{!!waiting && (
						<Text kind="foot" tone="muted" style={styles.waiting}>
							{waiting}
						</Text>
					)}
				</View>
			);
		case Status.SUSPENDED:
			if (!deleted) return <Line mark={<Icon name="pause.fill" size={13} tone="muted" />}>Environment paused. Sending a message resumes it.</Line>;
			return (
				<Card>
					<Line mark={<Icon name="archivebox" size={15} tone="muted" />}>
						Environment deleted. Branch <Text kind="code">{branch}</Text> is on origin.
					</Line>
					{owner && <Button title="Recreate environment" icon="arrow.counterclockwise" wide busy={busy} onPress={() => run(() => api.wake({ threadId: id }))} />}
					<ErrorText text={error} />
				</Card>
			);
		case Status.ERRORED:
			return <Stopped />;
	}
	return empty ? (
		<Text tone="muted" center style={styles.empty}>
			No messages yet
		</Text>
	) : null;
}

/** One line that is always there, so the chat doesn't jump when the agent starts and stops. */
function Now() {
	const { me, name } = usePeople();
	const { working, asked, retry, writing, present } = useStore(useOpen().state, (s) => ({ working: s.thread?.status === Status.WORKING, asked: s.thread?.permissionPending, retry: s.retry, writing: !!s.streaming, present: s.live?.presentUserIds }));
	const here = (present ?? []).filter((id) => id !== me?.id).map(name);
	return (
		<Row style={styles.now}>
			<View style={styles.fill} accessibilityLiveRegion="polite">
				{asked ? (
					<Line mark={<Icon name="hand.raised" size={14} tone="muted" />}>Agent is waiting for an answer</Line>
				) : (
					working && <Line mark={<Spinner />}>{retry || `Agent is ${writing ? 'writing' : 'working'}…`}</Line>
				)}
			</View>
			{here.length > 0 && (
				<Row gap={space.xs} accessible accessibilityLabel={`${here.join(', ')} · here now`}>
					{here.slice(0, 4).map((n) => (
						<View key={n} style={styles.face}>
							<Avatar name={n} size={22} />
						</View>
					))}
					<Text kind="foot" tone="muted" numberOfLines={1}>
						{here.length > 4 ? `+${here.length - 4} here now` : 'here now'}
					</Text>
				</Row>
			)}
		</Row>
	);
}

const Line = ({ mark, children }: { mark: ReactNode; children: ReactNode }) => (
	<Row top>
		<View style={styles.mark}>{mark}</View>
		<Text kind="sub" tone="muted" fill>
			{children}
		</Text>
	</Row>
);

const styles = StyleSheet.create({
	live: { paddingHorizontal: gutter, paddingVertical: space.m },
	mark: { width: 18, minHeight: 20, alignItems: 'center', justifyContent: 'center' },
	fill: { flex: 1 },
	waiting: { paddingLeft: 26 },
	empty: { paddingVertical: space.xxl },
	now: { minHeight: 28 },
	face: { marginLeft: -6, borderRadius: 13, borderWidth: 2, borderColor: color.bg, backgroundColor: color.bg }
});
