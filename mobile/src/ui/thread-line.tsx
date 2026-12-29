import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { usePeople, useWaiting } from '@/state/inbox';
import { Status, type Thread } from '@web/gen/banda/v1/banda_pb.js';
import { overlapsWith } from '@web/projects.ts';
import { Avatar } from './avatar';
import { Icon } from './icon';
import { PullChip } from './pull-chip';
import { Column, Row } from './stack';
import { StatusDot } from './status';
import { Text } from './text';
import { type } from './theme';

export type Line = {
	thread: Thread;
	title: string;
	/** What it is up to, in words. */
	state: string;
	/** Where, and whose it is. */
	about: string;
	age: string;
	unread: boolean;
	/** It stands for its race, which has no pull request of its own. */
	race?: boolean;
};

/** What VoiceOver says of a thread's row. */
export const threadLabel = ({ thread: t, title, state, about, age, unread }: Line, name: (id: string) => string) =>
	[unread && 'Unread', title, state, about, age, overlapsWith(t), t.presentUserIds.length && `Here now: ${t.presentUserIds.map(name).join(', ')}`].filter(Boolean).join(', ');

/** A thread in a list, on the board and on a person's page: its state's dot, title and age; under them what it is up to, where, and who is in it. */
export function ThreadLine({ thread: t, title, state, about, age, unread, race }: Line) {
	const { fontScale } = useWindowDimensions();
	const { name } = usePeople();
	const wait = useWaiting(t);
	const quiet = !unread && !wait && (t.settled || t.status === Status.SUSPENDED);
	return (
		<Row top>
			<View style={[styles.dot, { height: type.body.lineHeight * Math.min(fontScale, 2.4) }]}>
				<StatusDot status={t.status} waiting={!!wait} />
			</View>
			<Column gap={2} fill>
				<Row>
					<Text oneLine weight={unread ? '600' : undefined} tone={quiet ? 'muted' : 'default'} fill>
						{title}
					</Text>
					<Text kind="sub" tone="muted" digits>
						{age}
					</Text>
				</Row>
				<Row top>
					<Text kind="sub" tone="muted" numberOfLines={t.envWaiting ? undefined : 2} fill>
						{!!state && (
							<Text kind="sub" tone={wait ? 'attention' : t.status === Status.ERRORED ? 'destructive' : 'muted'}>
								{state}
							</Text>
						)}
						{!!state && !!about && (wait ? '  ' : ' · ')}
						{about}
					</Text>
					{t.pullRequest && !race && <PullChip pr={t.pullRequest} />}
					{t.overlapCount > 0 && (
						<Row gap={2}>
							<Icon name="exclamationmark.triangle" size={12} tone="warning" />
							<Text kind="foot" tone="warning">
								{t.overlapCount}
							</Text>
						</Row>
					)}
					{t.presentUserIds.slice(0, 3).map((u) => (
						<Avatar key={u} name={name(u)} size={20} />
					))}
				</Row>
			</Column>
		</Row>
	);
}

const styles = StyleSheet.create({ dot: { justifyContent: 'center' } });
