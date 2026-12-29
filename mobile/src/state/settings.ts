import { useCallback } from 'react';
import { useFocusEffect } from 'expo-router';
import { errorText, settingsApi } from '@/api/client';
import { sameSession } from '@/api/session';
import { createStore, useStore } from './store';
import type { GetGitHubResponse, GetGitLabResponse, GetSettingsResponse, GetWorkloadIdentityResponse } from '@web/gen/banda/v1/banda_pb.js';

// My settings and the forges, shared by the settings pages, so a change on one shows on the others.
export const settings = createStore<{ res?: GetSettingsResponse; error: string }>({ error: '' });
export const forges = createStore<{ github?: GetGitHubResponse; gitlab?: GetGitLabResponse; githubError: string; gitlabError: string }>({ githubError: '', gitlabError: '' });

export const identity = createStore<{ wi?: GetWorkloadIdentityResponse; error: string }>({ error: '' });

// Only the latest load applies: an earlier one can answer last, with what was there before.
let loads = 0;
export async function loadSettings() {
	const n = ++loads;
	try {
		const res = await settingsApi.getSettings({});
		if (n === loads) settings.set({ res, error: '' });
	} catch (e) {
		if (n === loads) settings.set({ error: errorText(e) });
	}
}

/** My settings, asked afresh whenever a page of them opens. */
export function useSettings() {
	useFocusEffect(useCallback(() => void loadSettings(), []));
	return useStore(settings, (s) => s);
}

/** Loads one of these into its store, unless someone else signed in meanwhile. */
async function load<T>(call: Promise<T>, done: (res: T) => void, failed: (error: string) => void) {
	const mine = sameSession();
	try {
		const res = await call;
		if (mine()) done(res);
	} catch (e) {
		if (mine()) failed(errorText(e));
	}
}
export const loadGitHub = () => load(settingsApi.getGitHub({}), (github) => forges.set({ github, githubError: '' }), (githubError) => forges.set({ githubError }));
export const loadGitLab = () => load(settingsApi.getGitLab({}), (gitlab) => forges.set({ gitlab, gitlabError: '' }), (gitlabError) => forges.set({ gitlabError }));
export const loadIdentity = () => load(settingsApi.getWorkloadIdentity({}), (wi) => identity.set({ wi, error: '' }), (error) => identity.set({ error }));

/** For the next person to sign in. */
export function clearSettings() {
	loads++;
	settings.set({ res: undefined, error: '' });
	identity.set({ wi: undefined, error: '' });
	forges.set({ github: undefined, gitlab: undefined, githubError: '', gitlabError: '' });
}
