import { useCallback, useEffect, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import type { PullRequest, PullRequestChoicesResponse, Thread } from '@web/gen/banda/v1/banda_pb.js';
import { live } from '@web/pullrequests.ts';
import { api, errorText } from '@/api/client';
import { useStore } from '@/state/store';
import type { OpenThread } from '@/state/thread';
import { haptic } from '@/ui';

/** The thread's pull request, loaded again when the thread hears it changed and when its page comes back into view. */
export function usePull(open: OpenThread, thread: Thread, owner: boolean) {
	const threadId = thread.id;
	const version = useStore(open.state, (s) => s.pull);
	const [pr, setPr] = useState<PullRequest>();
	const [canComment, setCanComment] = useState(false);
	const [loaded, setLoaded] = useState(false);
	const [loadError, setLoadError] = useState('');
	const [error, setError] = useState('');
	const [busy, setBusy] = useState(false);

	/** `refresh`: from the forge now, instead of what Banda has. */
	const load = useCallback(
		async (refresh = false) => {
			try {
				const res = await api.pullRequestGet({ threadId, refresh });
				setPr(res.pullRequest);
				setCanComment(res.canComment);
				setLoaded(true);
				setLoadError('');
			} catch (e) {
				setLoadError(errorText(e));
			}
		},
		[threadId]
	);
	useFocusEffect(
		useCallback(() => {
			void version;
			load();
		}, [load, version])
	);

	/** Runs a call that answers the pull request as it is then. What it failed with stays until the next one. */
	const act = async (call: Promise<{ pullRequest?: PullRequest }>) => {
		setBusy(true);
		try {
			const res = await call;
			if (res.pullRequest) setPr(res.pullRequest);
			setError('');
			haptic.done();
			return true;
		} catch (e) {
			setError(errorText(e));
			haptic.failed();
			return false;
		} finally {
			setBusy(false);
		}
	};

	const choices = useChoices(threadId, owner && !!pr?.summary && live(pr.summary));
	return { pr, canComment, loaded, loadError, error, busy, load, act, choices };
}
export type Pull = ReturnType<typeof usePull>;

/** Who may review and the repository's labels, asked once. Without them reviewers are typed and no label can be added. */
export function useChoices(threadId: string, wanted: boolean) {
	const [choices, setChoices] = useState<PullRequestChoicesResponse>();
	useEffect(() => {
		if (wanted) api.pullRequestChoices({ threadId }).then(setChoices, () => {});
	}, [threadId, wanted]);
	return { reviewers: choices?.reviewers ?? [], labels: choices?.labels ?? [] };
}
