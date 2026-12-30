import { useRef, type ComponentRef } from 'react';
import { Pressable, ScrollView } from 'react-native';
import { Image } from 'expo-image';
import type { Attachment } from '@web/gen/banda/v1/banda_pb.js';
import { fileSource } from '@/api/files';

export type PictureProps = { file: Attachment; width: number; height: number; onZoom: (zoomed: boolean) => void; onFail: (why: string) => void; onClose: () => void };

/** A picture that a pinch or two taps zoom, and a pull down closes. */
export function Picture({ file, width, height, onZoom, onFail, onClose }: PictureProps) {
	const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
	const zoom = useRef(1);
	const lastTap = useRef(0);

	// Twice zooms to where the finger is, and back.
	function tap(x: number, y: number) {
		const twice = Date.now() - lastTap.current < 300;
		lastTap.current = twice ? 0 : Date.now();
		if (!twice) return;
		const to = zoom.current > 1.1 ? { x: 0, y: 0, width, height } : { x: x - width / 6, y: y - height / 6, width: width / 3, height: height / 3 };
		scroll.current?.getScrollResponder()?.scrollResponderZoomTo({ ...to, animated: true });
	}
	return (
		<ScrollView
			ref={scroll}
			maximumZoomScale={6}
			minimumZoomScale={1}
			centerContent
			alwaysBounceVertical
			showsHorizontalScrollIndicator={false}
			showsVerticalScrollIndicator={false}
			style={{ width, height }}
			contentContainerStyle={{ width, height }}
			scrollEventThrottle={16}
			onScroll={(e) => {
				zoom.current = e.nativeEvent.zoomScale ?? 1;
				onZoom(zoom.current > 1.01);
			}}
			// Pulled down like Photos.
			onScrollEndDrag={(e) => zoom.current <= 1 && e.nativeEvent.contentOffset.y < -80 && onClose()}
		>
			<Pressable accessibilityRole="image" accessibilityLabel={file.name} onPress={(e) => tap(e.nativeEvent.locationX, e.nativeEvent.locationY)} style={{ width, height }}>
				<Image source={fileSource(file.id)} style={{ flex: 1 }} contentFit="contain" onError={(e) => onFail(e.error)} />
			</Pressable>
		</ScrollView>
	);
}
