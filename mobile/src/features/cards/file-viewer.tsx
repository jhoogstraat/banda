import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { FlatList, Modal, Pressable, ScrollView, Share, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Image } from 'expo-image';
import { fetch } from 'expo/fetch';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Attachment } from '@web/gen/banda/v1/banda_pb.js';
import { errorText } from '@/api/client';
import { downloaded, fileSource } from '@/api/files';
import { Code, color, haptic, Icon, IconButton, LoadState, space, Text, touch, type SFSymbol } from '@/ui';

export const isPicture = (f: Attachment) => f.mediaType.startsWith('image/');

/** A posted file over the whole screen: a picture to zoom into, with the others of its message beside it, or a text to read. */
export function FileViewer({ file, files, onClose }: { file: Attachment; files: Attachment[]; onClose: () => void }) {
	const picture = isPicture(file);
	return (
		<Modal visible animationType={picture ? 'fade' : 'slide'} presentationStyle={picture ? 'overFullScreen' : 'pageSheet'} transparent={picture} onRequestClose={onClose}>
			<SafeAreaProvider>{picture ? <Pictures files={files.filter(isPicture)} first={file} onClose={onClose} /> : <TextFile file={file} onClose={onClose} />}</SafeAreaProvider>
		</Modal>
	);
}

/** Hands a file to the system: save it, send it, open it in another app. Says why it couldn't. */
async function share(file: Attachment) {
	haptic.tap();
	try {
		await Share.share({ url: await downloaded(file) });
		return '';
	} catch (e) {
		haptic.failed();
		return errorText(e);
	}
}

function Pictures({ files, first, onClose }: { files: Attachment[]; first: Attachment; onClose: () => void }) {
	const { width, height } = useWindowDimensions();
	const insets = useSafeAreaInsets();
	const [at, setAt] = useState(Math.max(0, files.findIndex((f) => f.id === first.id)));
	const [zoomed, setZoomed] = useState(false);
	const [failed, setFailed] = useState<Record<string, string>>({});
	const file = files[at] ?? first;
	const fail = (id: string, why: string) => setFailed((all) => ({ ...all, [id]: why }));
	return (
		<View style={[StyleSheet.absoluteFill, styles.dark]}>
			<FlatList
				data={files}
				horizontal
				pagingEnabled
				scrollEnabled={!zoomed}
				initialScrollIndex={at}
				getItemLayout={(_, index) => ({ length: width, offset: width * index, index })}
				keyExtractor={(f) => f.id}
				showsHorizontalScrollIndicator={false}
				onMomentumScrollEnd={(e) => setAt(Math.round(e.nativeEvent.contentOffset.x / width))}
				renderItem={({ item }) => <Picture file={item} width={width} height={height} onZoom={setZoomed} onFail={(why) => fail(item.id, why)} onClose={onClose} />}
			/>
			<View style={[styles.bar, styles.over, { paddingTop: insets.top }]}>
				<Text kind="sub" numberOfLines={1} style={[styles.name, styles.onDark]}>
					{failed[file.id] || [files.length > 1 && `${at + 1} of ${files.length}`, file.name].filter(Boolean).join(' · ')}
				</Text>
				<OnDark icon="square.and.arrow.up" label="Share or save" onPress={async () => fail(file.id, await share(file))} />
				<OnDark icon="xmark" label="Close" onPress={onClose} />
			</View>
		</View>
	);
}

type PictureProps = { file: Attachment; width: number; height: number; onZoom: (zoomed: boolean) => void; onFail: (why: string) => void; onClose: () => void };

function Picture({ file, width, height, onZoom, onFail, onClose }: PictureProps) {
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
				<Image source={fileSource(file.id)} style={styles.fill} contentFit="contain" onError={(e) => onFail(e.error)} />
			</Pressable>
		</ScrollView>
	);
}

function TextFile({ file, onClose }: { file: Attachment; onClose: () => void }) {
	const [text, setText] = useState<string>();
	const [error, setError] = useState('');
	const [tries, setTries] = useState(0);
	useEffect(() => {
		const ctrl = new AbortController();
		const { uri, headers } = fileSource(file.id);
		fetch(uri, { headers, credentials: 'omit', signal: ctrl.signal })
			.then(async (res) => {
				if (!res.ok) throw new Error((await res.text()).trim());
				setText(await res.text());
			})
			.catch((e) => !ctrl.signal.aborted && setError(errorText(e)));
		return () => ctrl.abort();
	}, [file.id, tries]);
	return (
		<View style={styles.page}>
			<View style={styles.bar}>
				<Text kind="heading" numberOfLines={1} style={styles.name}>
					{file.name}
				</Text>
				{text !== undefined && <IconButton icon="square.and.arrow.up" label="Share or save" onPress={() => share(file)} />}
				<IconButton icon="xmark" label="Close" onPress={onClose} />
			</View>
			{text === undefined ? (
				<LoadState
					error={error}
					retry={() => {
						setError('');
						setTries(tries + 1);
					}}
				/>
			) : (
				<ScrollView contentContainerStyle={styles.text}>
					<Code code={text} lang={file.name} wrap />
				</ScrollView>
			)}
		</View>
	);
}

const OnDark = ({ icon, label, onPress }: { icon: SFSymbol; label: string; onPress: () => void }) => (
	<Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={styles.button}>
		<Icon name={icon} size={18} color={color.onScrim} />
	</Pressable>
);

const styles = StyleSheet.create({
	dark: { backgroundColor: color.photo },
	onDark: { color: color.onScrim },
	fill: { flex: 1 },
	bar: { flexDirection: 'row', alignItems: 'center', paddingLeft: space.l, paddingRight: space.s },
	over: { position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: color.scrim },
	name: { flex: 1 },
	button: { width: touch, height: touch, alignItems: 'center', justifyContent: 'center' },
	page: { flex: 1, backgroundColor: color.bg, paddingTop: space.s },
	text: { padding: space.l }
});
