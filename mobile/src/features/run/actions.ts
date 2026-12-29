import { timestampDate } from '@bufbuild/protobuf/wkt';
import { Alert } from 'react-native';
import { router } from 'expo-router';
import { api } from '@/api/client';
import { errorText } from '@/api/error';
import { openHref } from '@/state/links';
import { settle, snooze } from '@/state/shelve';
import { openThread, repoFixable } from '@/state/thread';
import { haptic, type SFSymbol } from '@/ui';
import { Mode, Status, type Thread } from '@web/gen/banda/v1/banda_pb.js';
import { noun } from '@web/pullrequests.ts';
import { isSnoozed } from '@web/snooze.ts';

/** One entry of a thread's menu. */
export type Action = { id: string; title: string; icon: SFSymbol; destructive?: boolean; disabled?: boolean; run: () => void };

/** Runs a call on a thread from wherever its menu is: what fails is said by its composer, or by an alert over a list. */
async function act(t: Thread, where: 'list' | 'thread', call: () => Promise<unknown>) {
	const open = where === 'thread' ? openThread(t.id) : undefined;
	let ok = true;
	if (open) ok = await open.act(call);
	else
		try {
			await call();
		} catch (e) {
			ok = false;
			Alert.alert(t.title || 'Untitled thread', errorText(e));
		}
	if (ok) haptic.done();
	else haptic.failed();
}

const when = (d: Date) => d.toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });

const rename = (t: Thread, where: 'list' | 'thread') =>
	Alert.prompt(
		'Rename this thread',
		'Everyone sees the new title.',
		[
			{ text: 'Cancel', style: 'cancel' },
			{ text: 'Rename', isPreferred: true, onPress: (title?: string) => void (title?.trim() && title !== t.title && act(t, where, () => api.renameThread({ threadId: t.id, title }))) }
		],
		'plain-text',
		t.title
	);

/**
 * What I can do with a thread, in groups: the menu under a thread's title and the one a long press opens in a list.
 * `me` is my user id. `where`: a list leaves out what only makes sense with the thread open.
 */
export function threadActions(t: Thread, me: string | undefined, where: 'list' | 'thread'): Action[][] {
	const owner = !!me && t.ownerId === me;
	const here = where === 'thread';
	const open = here ? openThread(t.id) : undefined;
	const page = (name: string) => () => router.push(`/t/${t.id}/${name}` as '/t/[id]/fork');
	const does = (call: () => Promise<unknown>) => () => void act(t, where, call);
	const id = { threadId: t.id };
	const snoozed = isSnoozed(t);
	const pull = t.pullRequestUrl;

	const make: (Action | false)[] = [
		{ id: 'fork', title: 'Fork: try another way', icon: 'arrow.triangle.branch', run: page('fork') },
		{ id: 'spawn', title: 'Spawn a sub-thread', icon: 'plus.square.on.square', run: page('spawn') },
		owner && { id: 'rename', title: 'Rename', icon: 'pencil', run: () => rename(t, where) },
		owner && !t.handoffTo && { id: 'handoff', title: 'Hand off to a teammate', icon: 'person.line.dotted.person', run: page('handoff') },
		owner && (!t.repoUrl || (!!open && repoFixable(open.state.get()))) && { id: 'repo', title: t.repoUrl ? 'Change the repository' : 'Add a repository', icon: 'folder.badge.plus', run: page('repo') }
	];
	const away: (Action | false)[] = [
		{ id: 'snooze', title: snoozed ? `Snoozed until ${when(timestampDate(t.snoozedUntil!))}` : 'Snooze', icon: 'moon.zzz', run: page('snooze') },
		snoozed && { id: 'unsnooze', title: 'Unsnooze', icon: 'bell', run: () => void snooze(t) },
		{ id: 'settle', title: t.settled ? 'Unsettle' : 'Settle', icon: t.settled ? 'arrow.uturn.backward.circle' : 'checkmark.circle', run: () => void settle(t) }
	];
	const agent: (Action | false)[] = [
		here && { id: 'run', title: 'Run settings', icon: 'slider.horizontal.3', run: page('run') },
		owner && here && { id: 'mode', title: t.mode === Mode.CHAT ? 'Back to agent mode' : 'Switch to chat mode', icon: t.mode === Mode.CHAT ? 'sparkles' : 'bubble.left.and.bubble.right', run: does(() => api.setMode({ ...id, mode: t.mode === Mode.CHAT ? Mode.AGENT : Mode.CHAT })) },
		owner && t.status === Status.ERRORED && { id: 'retry', title: 'Retry', icon: 'arrow.clockwise', run: does(() => api.retry(id)) },
		owner && t.environmentDeleted && { id: 'recreate', title: 'Recreate environment', icon: 'arrow.counterclockwise', run: does(() => api.environmentRecreate(id)) },
		owner && t.status === Status.WORKING && { id: 'stop', title: 'Interrupt the agent', icon: 'stop.fill', destructive: true, run: does(() => api.interrupt(id)) }
	];
	// The header's button on the web. Whether I can open a pull request (forgeReady) is known only with the thread open.
	const branch: (Action | false)[] = [
		here &&
			(t.pullRequest
				? { id: 'pull', title: `Show the ${noun(t.forge)}`, icon: 'arrow.triangle.pull', run: page('pull') }
				: pull && owner && t.forgeReady
					? { id: 'pull-create', title: `Create a ${noun(t.forge)}`, icon: 'arrow.triangle.pull', run: page('pull-create') }
					: pull
						? { id: 'pull-open', title: `Open a ${noun(t.forge)}`, icon: 'safari', run: () => void openHref(pull) }
						: owner && !!t.repoUrl && { id: 'push', title: 'Push the branch to origin', icon: 'arrow.up.to.line', run: does(() => api.push(id)) })
	];
	return [make, away, agent, branch].map((group) => group.filter((a) => !!a)).filter((group) => group.length);
}
