import { Image } from 'expo-image';
import { GestureDetector, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useState } from 'react';
import type { Attachment } from '@web/gen/banda/v1/banda_pb.js';
import { fileSource } from '@/api/files';

type PictureProps = { file: Attachment; width: number; height: number; onZoom: (zoomed: boolean) => void; onFail: (why: string) => void; onClose: () => void };

const most = 6;

/** A picture that a pinch or two taps zoom, and a pull down closes: Android's scroll view has no zoom. */
export function Picture({ file, width, height, onZoom, onFail, onClose }: PictureProps) {
	const scale = useSharedValue(1);
	const x = useSharedValue(0);
	const y = useSharedValue(0);
	const from = useSharedValue({ scale: 1, x: 0, y: 0, fx: 0, fy: 0 });
	const [zoomed, setZoomed] = useState(false);
	const zoom = (on: boolean) => (setZoomed(on), onZoom(on));

	const within = (v: number, size: number, s: number) => {
		'worklet';
		const most = (size * (s - 1)) / 2;
		return Math.min(most, Math.max(-most, v));
	};
	/** Settles at a scale with the picture still over the screen. */
	const rest = (s: number, tx: number, ty: number) => {
		'worklet';
		scale.set(withTiming(s, { duration: 200 }));
		x.set(withTiming(within(tx, width, s), { duration: 200 }));
		y.set(withTiming(within(ty, height, s), { duration: 200 }));
		scheduleOnRN(zoom, s > 1);
	};
	const start = (fx: number, fy: number) => {
		'worklet';
		from.set({ scale: scale.get(), x: x.get(), y: y.get(), fx: fx - width / 2, fy: fy - height / 2 });
	};

	const pinch = usePinchGesture({
		onActivate: (e) => {
			'worklet';
			start(e.focalX, e.focalY);
		},
		onUpdate: (e) => {
			'worklet';
			const f = from.get();
			const s = Math.min(most, Math.max(0.8, f.scale * e.scale));
			// What is between the fingers stays there.
			scale.set(s);
			x.set(f.fx - ((f.fx - f.x) * s) / f.scale);
			y.set(f.fy - ((f.fy - f.y) * s) / f.scale);
		},
		onDeactivate: () => {
			'worklet';
			rest(Math.max(1, scale.get()), x.get(), y.get());
		}
	});
	const move = usePanGesture({
		enabled: zoomed,
		maxPointers: 1,
		onActivate: () => {
			'worklet';
			start(0, 0);
		},
		onUpdate: (e) => {
			'worklet';
			x.set(within(from.get().x + e.translationX, width, scale.get()));
			y.set(within(from.get().y + e.translationY, height, scale.get()));
		}
	});
	const pull = usePanGesture({
		enabled: !zoomed,
		maxPointers: 1,
		activeOffsetY: 16,
		failOffsetX: [-16, 16],
		onUpdate: (e) => {
			'worklet';
			y.set(Math.max(0, e.translationY));
		},
		onDeactivate: (e) => {
			'worklet';
			if (e.translationY > 100) scheduleOnRN(onClose);
			else y.set(withTiming(0, { duration: 200 }));
		}
	});
	const twice = useTapGesture({
		numberOfTaps: 2,
		onActivate: (e) => {
			'worklet';
			if (scale.get() > 1.1) rest(1, 0, 0);
			else rest(3, (width / 2 - e.x) * 2, (height / 2 - e.y) * 2);
		}
	});
	const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }, { translateY: y.get() }, { scale: scale.get() }] }));

	return (
		<GestureDetector gesture={useSimultaneousGestures(pinch, move, pull, twice)}>
			<Animated.View accessible accessibilityRole="image" accessibilityLabel={file.name} collapsable={false} style={{ width, height }}>
				<Animated.View style={[{ flex: 1 }, style]}>
					<Image source={fileSource(file.id)} style={{ flex: 1 }} contentFit="contain" onError={(e) => onFail(e.error)} />
				</Animated.View>
			</Animated.View>
		</GestureDetector>
	);
}
