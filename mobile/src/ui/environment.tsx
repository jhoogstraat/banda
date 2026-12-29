import { useEffect, useState } from 'react';
import { ScrollView } from 'react-native';
import { Status, type Thread } from '@web/gen/banda/v1/banda_pb.js';
import { api, errorText } from '@/api/client';
import { useStore } from '@/state/store';
import { isOwner, type OpenThread } from '@/state/thread';
import { Button } from './button';
import { ErrorText } from './card';
import { Empty, LoadState } from './empty';

/**
 * What a page that needs the thread's environment (files, the preview) shows while it doesn't run: that it is paused
 * and can be woken, that it starts and what that waits on, or `error`.
 */
export function EnvironmentState({ open, thread, error, retry }: { open: OpenThread; thread: Thread; error?: string; retry?: () => void }) {
	const { waiting, reason } = useStore(open.state, ({ waiting, reason }) => ({ waiting, reason }));
	const [waking, setWaking] = useState(false);
	const [failed, setFailed] = useState('');
	const owner = isOwner(thread);

	useEffect(() => {
		if (!waking) return;
		const ctrl = new AbortController();
		(async () => {
			try {
				for await (const res of api.previewWatch({ threadId: thread.id, wake: true }, { signal: ctrl.signal })) if (res.running) break;
			} catch (e) {
				if (!ctrl.signal.aborted) setFailed(errorText(e));
			}
			if (!ctrl.signal.aborted) setWaking(false);
		})();
		return () => ctrl.abort();
	}, [waking, thread.id]);

	const wake = () => {
		setFailed('');
		setWaking(true);
	};
	const recreate = async () => {
		setFailed('');
		if (!(await open.recreate())) setFailed(open.state.get().error);
	};

	return (
		<ScrollView contentInsetAdjustmentBehavior="automatic">
			{waking || thread.status === Status.STARTING ? (
				<Starting waiting={waiting} />
			) : thread.status === Status.SUSPENDED && thread.environmentDeleted ? (
				<Empty icon="archivebox" title="Environment deleted" text={`Branch ${thread.branch} is on origin.`}>
					{owner && <Button title="Recreate environment" onPress={recreate} />}
				</Empty>
			) : thread.status === Status.SUSPENDED ? (
				<Empty icon="pause.circle" title="Environment paused" text={owner ? undefined : 'It resumes when the owner opens it or the agent gets a prompt.'}>
					{owner && <Button title="Wake it" onPress={wake} />}
				</Empty>
			) : thread.status === Status.ERRORED ? (
				<Empty icon="exclamationmark.triangle" title="The environment is not running" text={reason || error}>
					{owner && <Button title="Retry" onPress={open.retry} />}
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
