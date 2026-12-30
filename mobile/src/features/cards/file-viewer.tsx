import { useEffect, useState } from 'react';
import { FlatList, Modal, Platform, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { fetch } from 'expo/fetch';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Attachment } from '@web/gen/banda/v1/banda_pb.js';
import { errorText } from '@/api/error';
import { fileSource, handings } from '@/api/files';
import { useLoad } from '@/state/use-load';
import { Code, color, ErrorText, haptic, Icon, IconButton, LoadState, Over, Row, sheet, space, Tap, Text, touch, useEnd, type SFSymbol } from '@/ui';
import { Picture } from './picture';

export const isPicture = (f: Attachment) => f.mediaType.startsWith('image/');

/** A posted file over the whole screen: a picture to zoom into, with the others of its message beside it, or a text to read. */
export function FileViewer({ file, files, onClose }: { file: Attachment; files: Attachment[]; onClose: () => void }) {
	return isPicture(file) ? <PictureFile file={file} files={files} onClose={onClose} /> : <TextFile file={file} onClose={onClose} />;
}

function PictureFile({ file, files, onClose }: { file: Attachment; files: Attachment[]; onClose: () => void }) {
	// Android's window takes the color of the status bar's icons as it opens: they turn light first.
	const [lit, setLit] = useState(Platform.OS === 'ios');
	useEffect(() => setLit(true), []);
	return (
		<>
			{Platform.OS === 'android' && <StatusBar style="light" />}
			<Modal visible={lit} animationType="fade" presentationStyle="overFullScreen" transparent statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
				<SafeAreaProvider>
					{/* Android's window of its own needs one for the gestures in it. */}
					<GestureHandlerRootView style={styles.fill}>
						<Pictures files={files.filter(isPicture)} first={file} onClose={onClose} />
					</GestureHandlerRootView>
				</SafeAreaProvider>
			</Modal>
		</>
	);
}

/** Hands a file to the system. Says why it couldn't. */
async function hand(file: Attachment, run: (typeof handings)[number]['run']) {
	haptic.tap();
	try {
		await run(file);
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
			<Row gap={0} style={[styles.bar, styles.over, { paddingTop: insets.top }]}>
				<Text kind="sub" numberOfLines={1} fill style={styles.onDark}>
					{failed[file.id] || [files.length > 1 && `${at + 1} of ${files.length}`, file.name].filter(Boolean).join(' · ')}
				</Text>
				{handings.map(({ run, ...look }) => (
					<OnDark key={look.label} {...look} onPress={async () => fail(file.id, await hand(file, run))} />
				))}
				<OnDark icon="xmark" label="Close" onPress={onClose} />
			</Row>
		</View>
	);
}

function TextFile({ file, onClose }: { file: Attachment; onClose: () => void }) {
	const { data: text, error, reload } = useLoad(async (signal) => {
		const { uri, headers } = fileSource(file.id);
		const res = await fetch(uri, { headers, credentials: 'omit', signal });
		if (!res.ok) throw new Error((await res.text()).trim());
		return res.text();
	}, [file.id]);
	const [failed, setFailed] = useState('');
	const end = useEnd();
	const actions = text !== undefined && handings.map(({ run, ...look }) => <IconButton key={look.label} {...look} onPress={async () => setFailed(await hand(file, run))} />);
	const head = (
		<Row gap={0} style={[styles.bar, styles.head]}>
			<Text kind="heading" numberOfLines={1} fill>
				{file.name}
			</Text>
			{actions}
			<IconButton icon="xmark" label="Close" onPress={onClose} />
		</Row>
	);
	return (
		<Over title={file.name} onClose={onClose} actions={actions} head={head}>
			<ErrorText text={failed} style={styles.failed} />
			{text === undefined ? (
				<LoadState error={error} retry={reload} />
			) : (
				<ScrollView style={styles.page} contentContainerStyle={[styles.text, { paddingBottom: space.l + end }]}>
					<Code code={text} lang={file.name} wrap />
				</ScrollView>
			)}
		</Over>
	);
}

const OnDark = ({ icon, label, onPress }: { icon: SFSymbol; label: string; onPress: () => void }) => (
	<Tap label={label} onPress={onPress} style={styles.button}>
		<Icon name={icon} size={18} color={color.onScrim} />
	</Tap>
);

const styles = sheet(() => ({
	dark: { backgroundColor: color.photo },
	onDark: { color: color.onScrim },
	fill: { flex: 1 },
	bar: { paddingLeft: space.l, paddingRight: space.s },
	over: { position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: color.scrim },
	button: { width: touch, height: touch, alignItems: 'center', justifyContent: 'center' },
	head: { paddingTop: space.s, backgroundColor: color.bg },
	failed: { paddingHorizontal: space.l, paddingBottom: space.s },
	page: { flex: 1, backgroundColor: color.bg },
	text: { padding: space.l }
}));
