import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { SetupState } from '@web/gen/banda/v1/banda_pb.js';
import { lines } from '@web/tools.ts';
import { api } from '@/api/client';
import { Output } from '@/features/cards';
import { usePeople } from '@/state/inbox';
import { useStore } from '@/state/store';
import { repoFixable, type ThreadState } from '@/state/thread';
import { Button, Card, ErrorText, Icon, space, Text, useCall } from '@/ui';
import { useOpen, useOwner } from './open';

/** The setup step that failed, if that is why the thread stopped. */
function failedStep({ reason, rows }: ThreadState) {
	if (!reason.startsWith('Setup failed')) return undefined;
	const setup = rows.findLast((r) => r.item.kind === 'setup')?.item;
	return setup?.kind === 'setup' ? setup.steps.find((s) => s.state === SetupState.FAILED) : undefined;
}

/**
 * Why a thread stopped, with the end of a failed setup step's output. The owner retries, or debugs in the terminal (the
 * runner stays up after a failed step), or, when the repository was never checked out, changes or removes it.
 */
export function Stopped() {
	const open = useOpen();
	const owner = useOwner();
	const { name } = usePeople();
	const { reason, step, ownerId, onrepo } = useStore(open.state, (s) => ({ reason: s.reason, step: failedStep(s), ownerId: s.thread?.ownerId ?? '', onrepo: repoFixable(s) }));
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
			<View style={styles.head}>
				<Icon name="exclamationmark.circle" tone="destructive" style={styles.icon} />
				<View style={styles.text}>
					<Text kind="callout" weight="600">
						{reason || 'The environment stopped.'}
					</Text>
					<Text kind="sub" tone="muted">
						{says}
					</Text>
				</View>
			</View>
			{!!step?.output && <Output lines={lines(step.output.trimEnd()).slice(-12)} />}
			{owner && (
				<View style={styles.actions}>
					{onrepo && <Button title="Change the repository" icon="folder" look="filled" wide onPress={() => router.push({ pathname: '/t/[id]/[sheet]', params: { sheet: 'repo', id: open.id } })} />}
					<Button title="Retry" icon="arrow.clockwise" look={onrepo ? 'soft' : 'filled'} wide busy={busy} onPress={() => run(() => api.retry({ threadId: open.id }))} />
					{step && <Button title="Open terminal" icon="terminal" wide onPress={() => router.push({ pathname: '/t/[id]/terminal', params: { id: open.id } })} />}
				</View>
			)}
			<ErrorText text={error} />
		</Card>
	);
}

const styles = StyleSheet.create({
	head: { flexDirection: 'row', gap: space.s },
	icon: { paddingTop: 1 },
	text: { flex: 1, gap: space.xs },
	actions: { gap: space.s }
});
