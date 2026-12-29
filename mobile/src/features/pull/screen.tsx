import { useState } from 'react';
import { RefreshControl, Share, StyleSheet, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { PullState, type Thread } from '@web/gen/banda/v1/banda_pb.js';
import { live, noun, ref } from '@web/pullrequests.ts';
import { api } from '@/api/client';
import { usePeople } from '@/state/inbox';
import { openHref } from '@/state/links';
import { useThread, type OpenThread } from '@/state/thread';
import { Button, Empty, ErrorText, gutter, LoadState, space } from '@/ui';
import { ThreadGate } from '@/ui/thread-gate';
import { Checks } from './checks';
import { ForgeAction } from './forge-action';
import { Merge } from './merge';
import { Labels, Reviewers } from './people';
import { Summary } from './summary';
import { Talk } from './talk';
import { usePull } from './use-pull';

export const capital = (s: string) => s[0].toUpperCase() + s.slice(1);
const forgeName = (forge: string) => (forge === 'gitlab' ? 'GitLab' : 'GitHub');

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
	const { pr, load, act, busy, error } = pull;
	const [refreshing, setRefreshing] = useState(false);
	const s = pr?.summary;
	const what = noun(s?.forge ?? thread.forge);
	const refresh = async () => {
		setRefreshing(true);
		await load(true);
		setRefreshing(false);
	};

	return (
		<KeyboardAwareScrollView
			contentInsetAdjustmentBehavior="automatic"
			keyboardShouldPersistTaps="handled"
			keyboardDismissMode="interactive"
			bottomOffset={150} // the button under the field shows too
			contentContainerStyle={styles.page}
			refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
		>
			<Stack.Screen options={{ title: s ? `${capital(what)} ${ref(s)}` : capital(what) }} />
			{!pr || !s ? (
				pull.loaded ? (
					<Empty icon="arrow.triangle.pull" title={`This thread has no ${what}.`}>
						{owner && !!thread.repoUrl && <Button title={`Open a ${what}`} onPress={() => router.push({ pathname: '/t/[id]/[sheet]', params: { sheet: 'pull-create', id: threadId } })} />}
					</Empty>
				) : (
					<LoadState error={pull.loadError} retry={() => void load()} />
				)
			) : (
				<>
					<Stack.Toolbar placement="right">
						<Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="More">
							<Stack.Toolbar.MenuAction icon="safari" onPress={() => openHref(s.url)}>
								{`Open on ${forgeName(s.forge)}`}
							</Stack.Toolbar.MenuAction>
							<Stack.Toolbar.MenuAction icon="square.and.arrow.up" onPress={() => Share.share({ url: s.url })}>
								Share link
							</Stack.Toolbar.MenuAction>
							<Stack.Toolbar.MenuAction icon="arrow.clockwise" onPress={refresh}>
								{`Refresh from ${forgeName(s.forge)}`}
							</Stack.Toolbar.MenuAction>
							<Stack.Toolbar.MenuAction hidden={!owner || !live(s)} icon="pencil" onPress={() => router.push({ pathname: '/t/[id]/[sheet]', params: { sheet: 'pull-create', id: threadId, edit: '1' } })}>
								Edit title and description
							</Stack.Toolbar.MenuAction>
							<Stack.Toolbar.MenuAction hidden={!owner || s.state !== PullState.OPEN} disabled={busy} icon="circle.dashed" onPress={() => act(api.pullRequestUpdate({ threadId, draft: true }))}>
								Convert to draft
							</Stack.Toolbar.MenuAction>
						</Stack.Toolbar.Menu>
					</Stack.Toolbar>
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
	page: { paddingBottom: space.xxl },
	pad: { paddingHorizontal: gutter, paddingTop: space.m },
	error: { gap: space.s }
});
