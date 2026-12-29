// What can be done with the thread on screen: one table for the command palette, the header's menu and the shortcuts.
import type { Component } from 'svelte';
import { goto } from '$app/navigation';
import { timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt';
import MoonIcon from '@lucide/svelte/icons/moon';
import SparklesIcon from '@lucide/svelte/icons/sparkles';
import CheckIcon from '@lucide/svelte/icons/check';
import CornerLeftUpIcon from '@lucide/svelte/icons/corner-left-up';
import FileDiffIcon from '@lucide/svelte/icons/file-diff';
import FolderGit2Icon from '@lucide/svelte/icons/folder-git-2';
import FolderIcon from '@lucide/svelte/icons/folder';
import GitBranchPlusIcon from '@lucide/svelte/icons/git-branch-plus';
import GitForkIcon from '@lucide/svelte/icons/git-fork';
import GitPullRequestIcon from '@lucide/svelte/icons/git-pull-request';
import ArrowLeftRightIcon from '@lucide/svelte/icons/arrow-left-right';
import MessagesSquareIcon from '@lucide/svelte/icons/messages-square';
import PanelRightIcon from '@lucide/svelte/icons/panel-right';
import PencilIcon from '@lucide/svelte/icons/pencil';
import RotateCcwIcon from '@lucide/svelte/icons/rotate-ccw';
import SquareIcon from '@lucide/svelte/icons/square';
import SquareTerminalIcon from '@lucide/svelte/icons/square-terminal';
import UploadIcon from '@lucide/svelte/icons/upload';
import { api } from './api.js';
import { Mode, Status, type Thread } from './gen/banda/v1/banda_pb.js';
import { noun } from './pullrequests.js';
import { isSnoozed, presets } from './snooze.js';

/** `menu`: what the header's menu calls it, and under which of its lines it stands. */
export type Action = { label: string; icon: Component; keys?: string; run: () => unknown; menu?: [group: 1 | 2 | 3, label: string] };

/** The dialogs of the thread page. */
export type Asked = 'fork' | 'spawn' | 'rename' | 'handoff' | 'repo' | 'pull' | 'login';

/** What the thread page does for them. `act` runs a call, says why it failed and refreshes the page. */
export type Page = {
	act: (call: Promise<unknown>) => Promise<boolean>;
	ask: (dialog: Asked) => void;
	show: (tab: string) => void;
	togglePane: () => void;
};

/** No date unsnoozes. */
export const snooze = (t: Thread, until?: Date) => api.setView({ threadId: t.id, snoozedUntil: timestampFromDate(until ?? new Date(0)) });
export const snoozedUntil = (t: Thread) => (isSnoozed(t) ? timestampDate(t.snoozedUntil!).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : '');
export const switchMode = (t: Thread) => api.updateThread({ threadId: t.id, mode: t.mode === Mode.AGENT ? Mode.CHAT : Mode.AGENT });
export const push = (t: Thread) => api.push({ threadId: t.id });
export const retry = (t: Thread) => api.retry({ threadId: t.id });
export const recreate = (t: Thread) => api.wake({ threadId: t.id });

/** `repoFixable`: its repository's checkout failed, so it can still be changed. */
export function threadActions(t: Thread, owner: boolean, repoFixable: boolean, { act, ask, show, togglePane }: Page): Action[] {
	const chat = t.mode === Mode.CHAT;
	const pr = t.pullRequestUrl;
	const request = noun(t.forge);
	const repo = t.repoUrl ? 'Change the repository' : 'Add a repository';
	const settle = t.settled ? 'Unsettle' : 'Settle';
	const table: (Action & { when?: unknown })[] = [
		{ label: 'Toggle right pane', icon: PanelRightIcon, keys: 'P', run: togglePane },
		{ when: !!t.repoUrl, label: 'Show diff', icon: FileDiffIcon, keys: 'D', run: () => show('diff') },
		{ label: 'Show files', icon: FolderIcon, run: () => show('files') },
		{ when: owner, label: 'Open terminal', icon: SquareTerminalIcon, run: () => show('terminal') },
		{ label: 'Fork this thread', menu: [1, 'Fork: try another way'], icon: GitForkIcon, keys: 'F', run: () => ask('fork') },
		{ label: 'Spawn sub-thread', menu: [1, 'Spawn a sub-thread'], icon: GitBranchPlusIcon, keys: 'B', run: () => ask('spawn') },
		{ when: owner, label: 'Rename', menu: [1, 'Rename'], icon: PencilIcon, run: () => ask('rename') },
		{ when: owner && !t.handoffTo, label: 'Hand off to…', menu: [1, 'Hand off to a teammate'], icon: ArrowLeftRightIcon, run: () => ask('handoff') },
		{ when: owner && (!t.repoUrl || repoFixable), label: repo, menu: [1, repo], icon: FolderGit2Icon, run: () => ask('repo') },
		{ when: isSnoozed(t), label: 'Unsnooze', icon: MoonIcon, run: () => act(snooze(t)) },
		{ when: !isSnoozed(t), label: 'Snooze for 1 hour', icon: MoonIcon, run: () => act(snooze(t, presets[0][1]())) },
		{ when: !isSnoozed(t), label: `Snooze until ${presets[2][0].toLowerCase()}`, icon: MoonIcon, run: () => act(snooze(t, presets[2][1]())) },
		{ label: settle, menu: [2, settle], icon: CheckIcon, keys: 'E', run: () => act(api.setView({ threadId: t.id, settled: !t.settled })) },
		{
			when: owner,
			label: chat ? 'Switch to agent mode' : 'Switch to chat mode',
			menu: [3, chat ? 'Back to agent mode' : 'Switch to chat mode'],
			icon: chat ? SparklesIcon : MessagesSquareIcon,
			keys: 'M',
			run: () => act(switchMode(t))
		},
		{ when: owner && t.status === Status.ERRORED, label: 'Retry', menu: [3, 'Retry'], icon: RotateCcwIcon, run: () => act(retry(t)) },
		{ when: owner && t.status === Status.WORKING, label: 'Interrupt the agent', icon: SquareIcon, run: () => act(api.interrupt({ threadId: t.id })) },
		{ when: owner && t.environmentDeleted, label: 'Recreate environment', icon: RotateCcwIcon, run: () => act(recreate(t)) },
		{ when: t.pullRequest, label: `Show the ${request}`, icon: GitPullRequestIcon, run: () => show('pull') },
		{ when: !t.pullRequest && pr && owner && t.forgeReady, label: `Create a ${request}`, icon: GitPullRequestIcon, run: () => ask('pull') },
		{ when: !t.pullRequest && pr && !(owner && t.forgeReady), label: `Open a ${request}`, icon: GitPullRequestIcon, run: () => open(pr) },
		{ when: owner && !pr && t.repoUrl, label: 'Push the branch to origin', icon: UploadIcon, run: () => act(push(t)) },
		{ when: t.parentId, label: `Go to parent: ${t.parentTitle}`, icon: CornerLeftUpIcon, run: () => goto(`/t/${t.parentId}`) }
	];
	return table.filter((a) => !('when' in a) || a.when);
}
