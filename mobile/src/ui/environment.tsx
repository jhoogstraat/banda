import { ScrollView } from 'react-native';
import { Status, type Thread } from '@web/gen/banda/v1/banda_pb.js';
import { api } from '@/api/client';
import { useStore } from '@/state/store';
import { isOwner, type OpenThread } from '@/state/thread';
import { Button } from './button';
import { ErrorText } from './card';
import { Empty, LoadState } from './empty';
import { useCall } from './use-call';

/**
 * What a page that needs the thread's environment (files, the preview) shows while it doesn't run: that it is paused
 * and can be woken, that it starts and what that waits on, or `error`.
 */
export function EnvironmentState({ open, thread, error: failure, retry }: { open: OpenThread; thread: Thread; error?: string; retry?: () => void }) {
	const { waiting, reason } = useStore(open.state, ({ waiting, reason }) => ({ waiting, reason }));
	const error = failure && failure[0].toUpperCase() + failure.slice(1); // the runner's sentences start small
	const { busy, error: failed, run } = useCall();
	const id = { threadId: thread.id };
	const owner = isOwner(thread);
	const wake = () => run(() => api.wake(id));

	return (
		<ScrollView contentInsetAdjustmentBehavior="automatic">
			{thread.status === Status.STARTING ? (
				<Starting waiting={waiting} />
			) : thread.status === Status.SUSPENDED && thread.environmentDeleted ? (
				<Empty icon="archivebox" title="Environment deleted" text={`Branch ${thread.branch} is on origin.`}>
					{owner && <Button title="Recreate environment" busy={busy} onPress={wake} />}
				</Empty>
			) : thread.status === Status.SUSPENDED ? (
				<Empty icon="pause.circle" title="Environment paused" text={owner ? undefined : 'It resumes when the owner opens it or the agent gets a prompt.'}>
					{owner && <Button title="Wake it" busy={busy} onPress={wake} />}
				</Empty>
			) : thread.status === Status.ERRORED ? (
				<Empty icon="exclamationmark.triangle" title="The environment is not running" text={reason || error}>
					{owner && <Button title="Retry" busy={busy} onPress={() => run(() => api.retry(id))} />}
				</Empty>
			) : (
				<LoadState error={error} retry={retry} />
			)}
			<ErrorText text={failed} style={{ paddingHorizontal: 32 }} />
		</ScrollView>
	);
}

const Starting = ({ waiting }: { waiting: string }) => (
	<>
		<LoadState />
		<Empty title="Starting environment…" text={waiting} />
	</>
);
