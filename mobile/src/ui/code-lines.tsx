import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { StyleSheet, Text as Native, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture, useSimultaneousGestures, type PanGesture } from 'react-native-gesture-handler';
import Animated, { cancelAnimation, useAnimatedStyle, useDerivedValue, useSharedValue, withDecay, type SharedValue } from 'react-native-reanimated';
import { highlight, type Span } from '@web/chat/highlight.ts';
import { spans } from './code';
import { color, type } from './theme';

// Code as the rows of a virtualized list, for texts too long for one block (Code): a diff, a file. Lines highlight as
// they come near the screen, and without `wrap` a drag moves all of them sideways together.

const BLOCK = 100;
/** Past this a line is cut: laying out a minified file's one line would freeze the page. */
const LONGEST = 2000;

export type Lines = { count: number; /** The widest line, in characters. */ columns: number; at: (i: number) => Span[] };

/** `name`: the file's, for its language. */
export function codeLines(texts: string[], name: string): Lines {
	const shown = texts.map((t) => {
		const s = t.replace(/\t/g, '  ').replace(/\r$/, '');
		return s.length > LONGEST ? `${s.slice(0, LONGEST)} … cut here, the line has ${s.length} characters` : s;
	});
	const blocks = new Map<number, Span[][]>();
	return {
		count: shown.length,
		columns: shown.reduce((n, s) => Math.max(n, columns(s)), 0),
		at(i) {
			const b = Math.floor(i / BLOCK);
			let block = blocks.get(b);
			if (!block) blocks.set(b, (block = highlight(shown.slice(b * BLOCK, (b + 1) * BLOCK).join('\n'), name)));
			return block[i - b * BLOCK] ?? [];
		}
	};
}

/** How many characters wide a line is: Chinese, Japanese, Korean and emoji take two. */
const columns = (s: string) => s.length + (s.match(/[\u1100-\u115f\u2e80-\u9fff\uac00-\ud7a3\uf900-\ufaff\uff00-\uff60]/g)?.length ?? 0);

/** The size of code in a list: it grows with Dynamic Type, but less than prose, or a line would hold a few words. */
export function useCodeSize() {
	const { fontScale, width } = useWindowDimensions();
	const scale = Math.min(fontScale, MAX_SCALE);
	return { width, line: Math.ceil(type.code.lineHeight * scale), char: type.code.fontSize * 0.62 * scale };
}
const MAX_SCALE = 1.6;

// Read with get() and set(): the React Compiler would read `value` while rendering.
const Shift = createContext<SharedValue<number> | undefined>(undefined);

/**
 * Moves the CodeLines inside it sideways, `limit` points at most. A drag to the right at the start of the lines is left
 * to the page: it goes back. `also` recognizes beside it.
 */
export function Sideways({ limit, also, children }: { limit: number; also?: PanGesture; children: ReactNode }) {
	const x = useSharedValue(0);
	const from = useSharedValue(0);
	useEffect(() => {
		if (x.get() > limit) x.set(Math.max(0, limit));
	}, [limit, x]);
	const right = useDerivedValue<number>(() => (x.get() > 0 ? 1e6 : 8));
	const drag = usePanGesture({
		activeOffsetX: [-12, 12],
		failOffsetX: [limit > 0 ? -1e6 : -8, right],
		failOffsetY: [-10, 10],
		onTouchesDown: () => {
			'worklet';
			cancelAnimation(x);
		},
		onActivate: () => {
			'worklet';
			from.set(x.get());
		},
		onUpdate: (e) => {
			'worklet';
			x.set(Math.min(limit, Math.max(0, from.get() - e.translationX)));
		},
		onDeactivate: (e) => {
			'worklet';
			x.set(withDecay({ velocity: -e.velocityX, clamp: [0, Math.max(0, limit)] }));
		}
	});
	const none = usePanGesture({ enabled: false });
	const both = useSimultaneousGestures(drag, also ?? none);
	return (
		<Shift value={x}>
			<GestureDetector gesture={both}>
				<View style={styles.fill} collapsable={false}>
					{children}
				</View>
			</GestureDetector>
		</Shift>
	);
}

/** One line of code. `wide`: how wide its text's longest line is, `room`: how much of that shows. */
export function CodeLine({ line, wrap, wide, room }: { line: Span[]; wrap: boolean; wide: number; room: number }) {
	const text = (
		<Native numberOfLines={wrap ? undefined : 1} ellipsizeMode="clip" maxFontSizeMultiplier={MAX_SCALE} style={styles.code}>
			{line.length ? spans(line) : ' '}
		</Native>
	);
	return <View style={styles.clip}>{wrap ? text : <Shifted wide={wide} room={room}>{text}</Shifted>}</View>;
}

function Shifted({ wide, room, children }: { wide: number; room: number; children: ReactNode }) {
	const x = useContext(Shift);
	const max = Math.max(0, wide - room);
	// A file with short lines stops moving where its own longest one ends, instead of leaving the screen.
	const moved = useAnimatedStyle(() => ({ transform: [{ translateX: -Math.min(x?.get() ?? 0, max) }] }));
	return <Animated.View style={[{ width: Math.max(wide, room) }, moved]}>{children}</Animated.View>;
}

const styles = StyleSheet.create({
	fill: { flex: 1 },
	clip: { flex: 1, overflow: 'hidden' },
	code: { ...type.code, color: color.fg }
});
