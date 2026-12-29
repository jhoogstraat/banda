import { useEffect, useRef, useState } from 'react';
import type { PullRequest, PullRequestChoicesResponse, Thread } from '@web/gen/banda/v1/banda_pb.js';
import { live } from '@web/pullrequests.ts';
import { api } from '@/api/client';
import { useStore } from '@/state/store';
import type { OpenThread } from '@/state/thread';
import { useLoad } from '@/state/use-load';
import { useCall } from '@/ui';

/** The thread's pull request, loaded again when the thread hears it changed and when its page comes back into view. */
export function usePull(open: OpenThread, thread: Thread, owner: boolean) {
	const threadId = thread.id;
	const fresh = useRef(false);
	const { data, error: loadError, reload, set } = useLoad(() => api.pullRequestGet({ threadId, refresh: fresh.current }), [threadId, useStore(open.state, (s) => s.pull)]);
	const { busy, error, run } = useCall();
	const pr = data?.pullRequest;

	/** From the forge now, instead of what Banda has. */
	const refresh = async () => {
		fresh.current = true;
		const loading = reload(); // asks at once
		fresh.current = false;
		await loading;
	};
	/** Runs a call that answers the pull request as it is then. What it failed with stays until the next one. */
	const act = (call: Promise<PullRequest>) =>
		run(async () => {
			const pullRequest = await call;
			set((d) => d && { ...d, pullRequest });
		}, { always: true });

	return { pr, canComment: !!data?.canComment, loaded: !!data, loadError, error, busy, reload, refresh, act, choices: useChoices(threadId, owner && !!pr?.summary && live(pr.summary)) };
}
export type Pull = ReturnType<typeof usePull>;

/** Who may review and the repository's labels, asked once: the forge answers it. Without them reviewers are typed and no label can be added. */
export function useChoices(threadId: string, wanted: boolean) {
	const [choices, setChoices] = useState<PullRequestChoicesResponse>();
	useEffect(() => {
		if (wanted) api.pullRequestChoices({ threadId }).then(setChoices, () => {});
	}, [threadId, wanted]);
	return { reviewers: choices?.reviewers ?? [], labels: choices?.labels ?? [] };
}
