import { useCallback } from 'react';
import { useFocusEffect } from 'expo-router';
import { api } from '@/api/client';
import type { Thread } from '@web/gen/banda/v1/banda_pb.js';
import { merge } from '@web/inbox.ts';
import { createStore } from './store';
import { keepOpen } from './stream';

// Everyone's recent, unsettled threads with who is in them, live while a page shows them.
export const team = createStore({ board: undefined as Thread[] | undefined, offline: false });

let users = 0;
let ctrl: AbortController | undefined;

function hold() {
	if (!users++) {
		ctrl = new AbortController();
		keepOpen(
			ctrl.signal,
			async (signal) => {
				for await (const res of api.watchThreads({ team: true }, { signal })) team.set({ board: merge(team.get().board ?? [], res), offline: false });
			},
			() => team.set({ offline: true })
		);
	}
	return () => {
		if (!--users) ctrl?.abort();
	};
}

/** Keeps the board live while the calling page is on screen. */
export const useTeam = () => useFocusEffect(useCallback(hold, []));
