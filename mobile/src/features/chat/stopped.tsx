import { failedStep } from '@web/chat-text.ts';
import { lines } from '@web/tools.ts';
import { StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { api } from '@/api/client';
import { Output } from '@/features/cards';
import { usePeople } from '@/state/inbox';
import { useStore } from '@/state/store';
import { fixable, itemsOf } from '@/state/thread';
import { Button, Card, Column, ErrorText, Icon, Row, space, Text, useCall } from '@/ui';
import { useOpen, useOwner } from './open';

/**
 * Why a thread stopped, with the end of a failed setup step's output. The owner retries, or debugs in the terminal (the
 * runner stays up after a failed step), or, when the repository was never checked out, changes or removes it.
 */
export function Stopped() {
	const { id, state } = useOpen();
	const owner = useOwner();
	const { name } = usePeople();
	const { reason, step, ownerId, onrepo } = useStore(state, (s) => ({ reason: s.reason, step: failedStep(itemsOf(s), s.reason), ownerId: s.thread?.ownerId ?? '', onrepo: fixable(s) }));
	const { busy, error, run } = useCall();
	const says = !owner
		? `Only ${name(ownerId)} can retry this thread.`
		: onrepo
			? "Correct the repository's URL or base branch, or remove it. The folder's files are untouched."
			: step
				? 'Fix it in the terminal or the repository, then retry.'
				: 'Retry starts the environment again; the checkout and the chat are kept.';
	return (
		<Card accessibilityRole="alert">
			<Row top>
				<Icon name="exclamationmark.circle" tone="destructive" style={styles.icon} />
				<Column gap={space.xs} fill>
					<Text kind="callout" weight="600">
						{reason || 'The environment stopped.'}
					</Text>
					<Text kind="sub" tone="muted">
						{says}
					</Text>
				</Column>
			</Row>
			{!!step?.output && <Output lines={lines(step.output.trimEnd()).slice(-12)} />}
			{owner && (
				<Column>
					{onrepo && <Button title="Change the repository" icon="folder" look="filled" wide onPress={() => router.push(`/t/${id}/repo`)} />}
					<Button title="Retry" icon="arrow.clockwise" look={onrepo ? 'soft' : 'filled'} wide busy={busy} onPress={() => run(() => api.retry({ threadId: id }))} />
					{step && <Button title="Open terminal" icon="terminal" wide onPress={() => router.push(`/t/${id}/terminal`)} />}
				</Column>
			)}
			<ErrorText text={error} />
		</Card>
	);
}

const styles = StyleSheet.create({ icon: { paddingTop: 1 } });
