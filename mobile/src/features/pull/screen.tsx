import { useState } from 'react';
import { Platform, RefreshControl, Share, StyleSheet, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { forgeName } from '@web/forge.ts';
import { PullState, type Thread } from '@web/gen/banda/v1/banda_pb.js';
import { live, noun, ref } from '@web/pullrequests.ts';
import { api } from '@/api/client';
import { usePeople } from '@/state/inbox';
import { openHref } from '@/state/links';
import { useThread, type OpenThread } from '@/state/thread';
import { Bar, barIcon, Button, color, Empty, ErrorText, gutter, LoadState, space, useEnd } from '@/ui';
import { ThreadGate } from '@/ui/thread-gate';
import { Checks } from './checks';
import { ForgeAction } from './forge-action';
import { Merge } from './merge';
import { Labels, Reviewers } from './people';
import { Summary } from './summary';
import { Talk } from './talk';
import { usePull } from './use-pull';

export const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

/** The thread's pull request (GitLab: merge request): its state, what it waits on, and its conversation. */
export function PullScreen() {
	const { id } = useLocalSearchParams<{ id: string }>();
	const open = useThread(id);
	return <ThreadGate open={open}>{(thread) => <Page open={open} thread={thread} />}</ThreadGate>;
}

function Page({ open, thread }: { open: OpenThread; thread: Thread }) {
	const threadId = thread.id;
	const { me } = usePeople();
	const owner = thread.ownerId === me?.id;
	const pull = usePull(open, thread, owner);
	const { pr, act, busy, error } = pull;
	const [refreshing, setRefreshing] = useState(false);
	const s = pr?.summary;
	const what = noun(s?.forge ?? thread.forge);
	const refresh = async () => {
		setRefreshing(true);
		await pull.refresh();
		setRefreshing(false);
	};

	return (
		<KeyboardAwareScrollView
			contentInsetAdjustmentBehavior="automatic"
			keyboardShouldPersistTaps="handled"
			keyboardDismissMode="interactive"
			bottomOffset={150} // the button under the field shows too
			contentContainerStyle={{ paddingBottom: space.xxl + useEnd() }}
			refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} colors={[color.fg as string]} progressBackgroundColor={color.raised} />}
		>
			<Stack.Screen options={{ title: s ? `${capital(what)} ${ref(s)}` : capital(what) }} />
			{!pr || !s ? (
				pull.loaded ? (
					<Empty icon="arrow.triangle.pull" title={`This thread has no ${what}.`}>
						{owner && !!thread.repoUrl && <Button title={`Open a ${what}`} onPress={() => router.push({ pathname: '/t/[id]/[sheet]', params: { sheet: 'pull-create', id: threadId } })} />}
					</Empty>
				) : (
					<LoadState error={pull.loadError} retry={pull.reload} />
				)
			) : (
				<>
					<Bar placement="right">
						<Stack.Toolbar.Menu icon={barIcon('ellipsis')} accessibilityLabel="More">
							<Stack.Toolbar.MenuAction icon={barIcon('safari')} onPress={() => openHref(s.url)}>
								{`Open on ${forgeName(s.forge)}`}
							</Stack.Toolbar.MenuAction>
							<Stack.Toolbar.MenuAction icon={barIcon('square.and.arrow.up')} onPress={() => Share.share(Platform.OS === 'ios' ? { url: s.url } : { message: s.url })}>
								Share link
							</Stack.Toolbar.MenuAction>
							<Stack.Toolbar.MenuAction icon={barIcon('arrow.clockwise')} onPress={refresh}>
								{`Refresh from ${forgeName(s.forge)}`}
							</Stack.Toolbar.MenuAction>
							<Stack.Toolbar.MenuAction hidden={!owner || !live(s)} icon={barIcon('pencil')} onPress={() => router.push({ pathname: '/t/[id]/[sheet]', params: { sheet: 'pull-create', id: threadId, edit: '1' } })}>
								Edit title and description
							</Stack.Toolbar.MenuAction>
							<Stack.Toolbar.MenuAction hidden={!owner || s.state !== PullState.OPEN} disabled={busy} icon={barIcon('circle.dashed')} onPress={() => act(api.pullRequestUpdate({ threadId, draft: true }))}>
								Convert to draft
							</Stack.Toolbar.MenuAction>
						</Stack.Toolbar.Menu>
					</Bar>
					{/* What is shown is older than this failure. */}
					<ErrorText text={pull.loadError} style={styles.pad} />
					<Summary pr={pr} s={s} threadId={threadId} owner={owner} />
					<Merge pr={pr} s={s} thread={thread} owner={owner} pull={pull} />
					{!!error && (
						<View style={[styles.pad, styles.error]}>
							<ErrorText text={error} />
							<ForgeAction message={error} />
						</View>
					)}
					<Labels
						labels={pr.labels}
						choices={pull.choices.labels}
						editable={owner && live(s)}
						disabled={busy}
						onAdd={(l) => act(api.pullRequestUpdate({ threadId, addLabels: [l] }))}
						onRemove={(l) => act(api.pullRequestUpdate({ threadId, removeLabels: [l] }))}
					/>
					<Reviewers pr={pr} choices={pull.choices.reviewers} editable={owner && live(s)} disabled={busy} onAsk={(addReviewers) => act(api.pullRequestUpdate({ threadId, addReviewers }))} />
					<Checks pr={pr} s={s} />
					<Talk pr={pr} thread={thread} pull={pull} />
				</>
			)}
		</KeyboardAwareScrollView>
	);
}

const styles = StyleSheet.create({
	pad: { paddingHorizontal: gutter, paddingTop: space.m },
	error: { gap: space.s }
});
