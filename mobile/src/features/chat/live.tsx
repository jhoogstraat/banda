import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Status } from '@web/gen/banda/v1/banda_pb.js';
import { api } from '@/api/client';
import { usePeople } from '@/state/inbox';
import { useStore } from '@/state/store';
import { Avatar, Button, Card, color, ErrorText, gutter, Icon, space, Text, useCall } from '@/ui';
import { Spinner } from './fold';
import { useOpen, useOwner } from './open';
import { Plan } from './plan';
import { Stopped } from './stopped';

/** Under the last row: how the environment is, what the agent is doing right now, its plan, and who else is here. */
export function Live() {
	return (
		<View style={styles.live}>
			<Environment />
			<Now />
			<Plan />
		</View>
	);
}

function Environment() {
	const open = useOpen();
	const owner = useOwner();
	const { status, deleted, branch, waiting, empty } = useStore(open.state, (s) => ({
		status: s.thread?.status,
		deleted: s.thread?.environmentDeleted,
		branch: s.thread?.branch,
		waiting: s.waiting,
		empty: s.ready && !s.rows.length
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
					{owner && <Button title="Recreate environment" icon="arrow.counterclockwise" wide busy={busy} onPress={() => run(() => api.environmentRecreate({ threadId: open.id }))} />}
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
	const { status, asked, retry, writing, present } = useStore(useOpen().state, (s) => ({ status: s.thread?.status, asked: s.thread?.permissionPending, retry: s.retry, writing: !!s.streaming, present: s.present }));
	const here = present.filter((id) => id !== me?.id).map(name);
	const working = status === Status.WORKING;
	return (
		<View style={styles.now}>
			<View style={styles.fill} accessibilityLiveRegion="polite">
				{asked ? (
					<Line mark={<Icon name="hand.raised" size={14} tone="muted" />}>Agent is waiting for an answer</Line>
				) : (
					working && <Line mark={<Spinner />}>{retry || `Agent is ${writing ? 'writing' : 'working'}…`}</Line>
				)}
			</View>
			{here.length > 0 && (
				<View style={styles.here} accessible accessibilityLabel={`${here.join(', ')} · here now`}>
					{here.slice(0, 4).map((n) => (
						<View key={n} style={styles.face}>
							<Avatar name={n} size={22} />
						</View>
					))}
					<Text kind="foot" tone="muted" numberOfLines={1}>
						{here.length > 4 ? `+${here.length - 4} here now` : 'here now'}
					</Text>
				</View>
			)}
		</View>
	);
}

const Line = ({ mark, children }: { mark: ReactNode; children: ReactNode }) => (
	<View style={styles.line}>
		<View style={styles.mark}>{mark}</View>
		<Text kind="sub" tone="muted" style={styles.fill}>
			{children}
		</Text>
	</View>
);

const styles = StyleSheet.create({
	live: { paddingHorizontal: gutter, paddingTop: space.m, paddingBottom: space.m, gap: space.s },
	line: { flexDirection: 'row', alignItems: 'flex-start', gap: space.s },
	mark: { width: 18, minHeight: 20, alignItems: 'center', justifyContent: 'center' },
	fill: { flex: 1 },
	waiting: { paddingLeft: 26 },
	empty: { paddingVertical: space.xxl },
	now: { flexDirection: 'row', alignItems: 'center', gap: space.s, minHeight: 28 },
	here: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
	face: { marginLeft: -6, borderRadius: 13, borderWidth: 2, borderColor: color.bg, backgroundColor: color.bg }
});
