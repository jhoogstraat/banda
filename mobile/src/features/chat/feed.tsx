import { useEffect, useRef, useState, type RefObject } from 'react';
import { Keyboard, Platform, StyleSheet, TextInput, View } from 'react-native';
import { KeyboardAwareLegendList } from '@legendapp/list/keyboard';
import type { LegendListRef } from '@legendapp/list/react-native';
import { KeyboardEvents, KeyboardStickyView } from 'react-native-keyboard-controller';
import { useReducedMotion, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useStore } from '@/state/store';
import { Busy, Glass, gutter, haptic, Hold, Icon, Row, space, Tap, Text, touch } from '@/ui';
import type { FeedRow } from './feed-rows';
import { Edge } from './header';
import { FeedItem } from './item';
import { Live } from './live';
import { useFeed, useOpen } from './open';

type Props = {
	/** The row to open at and mark, by event key; else the newest. */
	at?: number;
	/** What the header and the strip cover at the top. */
	top: number;
	/** What the composer covers at the bottom, without the keyboard. */
	bottom: number;
	covered: SharedValue<number>;
};

/** The chat: opens at the newest row and stays there while the agent writes, unless the reader scrolled up. */
export function Feed({ at, top, bottom, covered }: Props) {
	const open = useOpen();
	const insets = useSafeAreaInsets();
	const list = useRef<LegendListRef>(null);
	const animated = !useReducedMotion();
	const { list: rows } = useFeed(open);
	const [mark, setMark] = useState(at);
	useEffect(() => {
		const t = setTimeout(() => setMark(undefined), 2500);
		return () => clearTimeout(t);
	}, []);
	const last = rows.at(-1)?.id;
	const start = at === undefined ? -1 : rows.findIndex((r) => r.row.key === at);
	// Set while the reader is up in the chat: the last row there was when they left the end.
	const [left, setLeft] = useState(start < 0 ? undefined : last);
	const lastRow = useRef(last);
	useEffect(() => {
		lastRow.current = last;
	});
	useEffect(() => list.current?.getState().listen('isNearEnd', (near) => setLeft(near ? undefined : lastRow.current)), []);
	// The list stays at its end when rows or the footer grow, but not when the strip appears and moves everything down.
	useEffect(
		() =>
			list.current?.getState().listen('headerSize', () => {
				if (list.current?.getState().isWithinMaintainScrollAtEndThreshold) requestAnimationFrame(() => list.current?.scrollToEnd({ animated: false }));
			}),
		[]
	);

	// On Android it loses its end to what comes while the keyboard closes, such as the message just sent.
	useEffect(() => {
		if (Platform.OS !== 'android') return;
		let atEnd = false;
		const on = [
			KeyboardEvents.addListener('keyboardWillHide', () => (atEnd = !!list.current?.getState().isWithinMaintainScrollAtEndThreshold)),
			KeyboardEvents.addListener('keyboardDidHide', () => atEnd && list.current?.scrollToEnd({ animated: false }))
		];
		return () => on.forEach((l) => l.remove());
	}, []);

	// Scrolling to where it is makes the list let go of its end.
	const hold = () => {
		const at = list.current?.getState();
		if (at?.isFollowingEnd) list.current?.scrollToOffset({ offset: at.scroll, animated: false });
	};

	const keyboard = Math.max(insets.bottom, space.m) - space.s;
	// Android measures a field from under the status bar, but the keyboard from the top of the screen.
	const onFocus = useShownField(list, top, Math.max(0, bottom - keyboard) + (Platform.OS === 'android' ? insets.top : 0), animated);
	return (
		<Hold value={hold}>
			<View style={styles.feed} onFocus={onFocus}>
				<KeyboardAwareLegendList<FeedRow>
					ref={list}
					data={rows}
					keyExtractor={(r) => r.id}
					renderItem={({ item, extraData }) => <FeedItem row={item} flash={item.row.key === extraData} />}
					extraData={mark}
					getItemType={(r) => r.row.kind}
					estimatedItemSize={90}
					drawDistance={600}
					{...(start < 0 ? { initialScrollAtEnd: true } : { initialScrollIndex: { index: start, viewPosition: 0.4 } })}
					maintainScrollAtEnd={{ animated: false }}
					maintainVisibleContentPosition={{ data: true, size: true }}
					alwaysRender={{ keys: rows.filter((r) => asks(r)).map((r) => r.id) }}
					ListHeaderComponent={<Older top={top} />}
					ListFooterComponent={<Live />}
					onStartReached={() => open.loadOlder()}
					onStartReachedThreshold={2}
					contentInsetAdjustmentBehavior="never"
					scrollIndicatorInsets={{ top, bottom }}
					contentInsetEndAdjustment={covered}
					keyboardOffset={keyboard}
					keyboardLiftBehavior="whenAtEnd"
					keyboardDismissMode="interactive"
					keyboardShouldPersistTaps="handled"
					applyWorkaroundForContentInsetHitTestBug
				/>
				<Edge />
				{left !== undefined && (
					<KeyboardStickyView style={[styles.dock, { bottom: bottom + space.s }]} offset={{ closed: 0, opened: keyboard }} pointerEvents="box-none">
						<ToEnd
							news={last !== left}
							onPress={() => {
								haptic.tap();
								list.current?.scrollToEnd({ animated });
							}}
						/>
					</KeyboardStickyView>
				)}
			</View>
		</Hold>
	);
}

/** Keeps the field of a card that gets the focus between what covers the feed at the top and, over the keyboard, at the bottom. */
function useShownField(list: RefObject<LegendListRef | null>, top: number, bottom: number, animated: boolean) {
	const waiting = useRef(false);
	const show = () => {
		const keyboard = Keyboard.metrics();
		waiting.current = !keyboard; // it is still coming
		if (!keyboard) return;
		TextInput.State.currentlyFocusedInput()?.measureInWindow((_x, y, _width, height) => {
			const above = y - 100 - top; // what it answers stays in sight
			const below = y + height + touch + space.l - (keyboard.screenY - bottom); // and so does the button under it
			const by = above < 0 ? above : Math.max(0, below);
			if (by && list.current) list.current.scrollToOffset({ offset: list.current.getState().scroll + by, animated });
		});
	};
	useEffect(() => {
		const shown = Keyboard.addListener('keyboardDidShow', () => {
			if (!waiting.current) return;
			show();
			// On Android the list doesn't have the room over the keyboard yet, and stops short.
			if (Platform.OS === 'android') setTimeout(show, 300);
		});
		return () => shown.remove();
	});
	return show;
}

/** A card a person may be typing into: it keeps its text while it is scrolled away. */
const asks = ({ row: i }: FeedRow) => (i.kind === 'request' || i.kind === 'permission') && !i.resolved;

const ToEnd = ({ news, onPress }: { news: boolean; onPress: () => void }) => (
	<Glass interactive style={styles.glass}>
		<Tap label={news ? 'Something new. Scroll to the end' : 'Scroll to the end'} onPress={onPress}>
			<Row style={styles.toEnd}>
				<Icon name="arrow.down" size={16} weight="semibold" />
				{news && (
					<Text kind="sub" weight="600">
						New
					</Text>
				)}
			</Row>
		</Tap>
	</Glass>
);

/** The top of the chat: older messages load by themselves on nearing it. */
function Older({ top }: { top: number }) {
	const open = useOpen();
	const { more, loading } = useStore(open.state, (s) => ({ more: s.oldest > 1n, loading: s.loadingOlder }));
	return (
		<View style={{ paddingTop: top }}>
			{more && (
				<Tap disabled={loading} onPress={() => open.loadOlder()}>
					<Row style={styles.older}>
						{loading && <Busy size="small" />}
						<Text kind="sub" tone="muted">
							{loading ? 'Loading earlier messages…' : 'Load earlier messages'}
						</Text>
					</Row>
				</Tap>
			)}
		</View>
	);
}

const styles = StyleSheet.create({
	feed: { flex: 1 },
	dock: { position: 'absolute', right: gutter },
	glass: { borderRadius: touch / 2 },
	toEnd: { minWidth: touch, minHeight: touch, paddingHorizontal: space.m, justifyContent: 'center' },
	older: { minHeight: touch, justifyContent: 'center' }
});
