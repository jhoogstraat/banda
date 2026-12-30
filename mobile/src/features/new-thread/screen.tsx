import { useCallback, useEffect, useRef, type ComponentRef } from 'react';
import { Platform, ScrollView, TextInput, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '@/api/client';
import { attachFrom, removeFile, retryUpload } from '@/state/attach';
import { composeOf } from '@/state/compose';
import { openInstead, openTab } from '@/state/links';
import { useStore } from '@/state/store';
import { ask, Attachments, AttachMenu, Button, caret, Chip, ChoiceMenu, Close, color, ErrorText, gutter, haptic, IconButton, Note, radius, Row, sheet, space, Text, type, useCall, useHeaderInset } from '@/ui';
import { leaveFor } from '@/ui/form';
import { PermissionMode } from '@web/gen/banda/v1/banda_pb.js';
import { efforts, models, shortModel, raceTries, tryOptions } from '@web/options.ts';
import { permissionModes } from '@web/permissions.ts';
import { profileOptions } from '@web/profiles.ts';
import { noRepo, projectName } from '@web/projects.ts';
import { choices, remember, startOver, useChoices } from './choices';

/** A new thread is an empty chat: the first message creates it. */
export function NewThreadScreen() {
	const c = useChoices();
	const { set } = choices;
	const { repo } = useLocalSearchParams<{ repo?: string }>();
	const insets = useSafeAreaInsets();
	const header = useHeaderInset();
	const box = composeOf('new');
	const { text, files } = useStore(box, (s) => s);
	const keyboard = useReanimatedKeyboardAnimation();
	const aboveKeyboard = useAnimatedStyle(() => ({ paddingBottom: Math.max(-keyboard.height.get(), insets.bottom) + space.s }));
	const input = useRef<ComponentRef<typeof TextInput>>(null);
	const { busy, error, setError, run } = useCall();

	// /new?repo=<url> starts on that repository, from a project's own button.
	useEffect(() => void startOver(repo), [repo]);
	// Writing goes on after the repository was picked.
	useFocusEffect(
		useCallback(() => {
			if (Platform.OS === 'ios') return input.current?.focus();
			// Android takes the focus away again while the picker still leaves.
			const timer = setTimeout(() => input.current?.focus(), 350);
			return () => clearTimeout(timer);
		}, [])
	);

	const uploading = files.some((f) => !f.sent);

	function start() {
		if (uploading || !text.trim()) return;
		if (!c.repoUrl) {
			haptic.failed();
			return setError('Choose a repository first.');
		}
		const req = {
			repoUrl: c.repoUrl === noRepo ? '' : c.repoUrl,
			baseBranch: c.baseBranch,
			prompt: text,
			tries: raceTries(c.tries, c.model, c.effort),
			permissionMode: permissionModes[c.permissions] ?? PermissionMode.BYPASS,
			profile: c.profile,
			attachments: files.map((f) => f.sent!)
		};
		run(
			async () => {
				const { threads } = await api.createThreads(req);
				remember(c);
				if (box.get().text === text) box.set({ text: '', files: [] }); // else the page was closed, and the next task begun
				return threads;
			},
			{ then: (threads) => leaveFor(threads.length > 1 ? `/compare?race=${threads[0].raceId}` : `/t/${threads[0].id}`) }
		);
	}

	const project = c.repoUrl && projectName(c.repoUrl);

	return (
		<Animated.View style={[styles.page, { paddingTop: header }, aboveKeyboard]}>
			<Close />
			{!!c.connect && (
				<Row style={styles.connect}>
					<Note icon="powerplug" text="Connect Claude Code to start a thread." style={styles.fill} />
					<Button small title={c.connect === 'key' ? 'Add an API key' : 'Connect'} onPress={() => openInstead('/settings/claude')} />
				</Row>
			)}
			<TextInput
				ref={input}
				multiline
				autoFocus
				editable={!busy}
				value={text}
				onChangeText={(text) => box.set({ text })}
				placeholder="What should the agent work on?"
				placeholderTextColor={color.mutedFg}
				{...caret}
				accessibilityLabel="Task"
				maxFontSizeMultiplier={2}
				style={styles.input}
			/>
			{!text && !files.length && (
				<Text kind="sub" tone="muted" style={styles.note}>
					It works in its own sandbox, {c.repoUrl === noRepo ? 'in an empty folder' : 'on its own branch'}. Teammates can follow along and join in.
				</Text>
			)}
			<Attachments files={files} onRemove={(key) => removeFile(box, key)} onRetry={(f) => retryUpload(box, f)} />
			<View style={styles.bar}>
				<ErrorText text={error || c.failed} style={styles.error} />
				{/\bin Settings\b/.test(error) && <Button small title="Open Settings" onPress={() => openTab('/settings')} style={styles.fix} />}
				{/* All of them in view; with large text they scroll. */}
				<ScrollView keyboardShouldPersistTaps="always" style={styles.options} contentContainerStyle={styles.chips}>
					<Chip
						icon={c.repoUrl === noRepo ? 'folder' : 'shippingbox'}
						label={project || 'Choose repository'}
						trailing="chevron.right"
						onPress={() => !busy && router.push('/new/repo')}
						accessibilityLabel={`Repository: ${project || 'none chosen'}`}
						style={styles.chip}
					/>
					{c.repoUrl !== noRepo && (
						<Chip
							icon="arrow.triangle.branch"
							label={c.baseBranch}
							onPress={() => ask('Base branch', 'The thread’s own branch starts from it.', 'Use', (b) => set({ baseBranch: b.trim() }), c.baseBranch)}
							accessibilityLabel={`Base branch: ${c.baseBranch}`}
							style={styles.chip}
						/>
					)}
					<ChoiceMenu label="Model" icon="cpu" value={c.model} options={models} onPick={(model) => set({ model })} short={shortModel} />
					<ChoiceMenu label="Effort" icon="brain" value={c.effort} options={efforts} onPick={(effort) => set({ effort })} />
					<ChoiceMenu label="Profile" icon="person.text.rectangle" value={c.profile} options={profileOptions} onPick={(profile) => set({ profile })} />
					<ChoiceMenu label="Permissions" icon="shield" value={c.permissions} options={Object.keys(permissionModes)} onPick={(permissions) => set({ permissions })} />
					<ChoiceMenu label="Try N ways" icon="flag.checkered" value={c.tries} options={tryOptions} onPick={(tries) => set({ tries })} />
				</ScrollView>
				<Row style={styles.row}>
					<AttachMenu disabled={busy} onPick={async (source) => setError(await attachFrom(box, source))} />
					<View style={styles.fill} />
					<IconButton icon="arrow.up" label="Start the thread" look="filled" size={17} busy={busy} disabled={!text.trim() || uploading} onPress={start} />
				</Row>
			</View>
		</Animated.View>
	);
}

const styles = sheet(() => ({
	page: { flex: 1 },
	fill: { flex: 1 },
	connect: { marginHorizontal: gutter, marginTop: space.s, paddingLeft: space.m, padding: space.s, borderRadius: radius.m, borderCurve: 'continuous', backgroundColor: color.muted },
	input: { ...type.body, lineHeight: undefined, color: color.fg, marginHorizontal: Platform.OS === 'android' ? gutter - 4 : gutter, marginTop: space.m, marginBottom: space.s, paddingTop: 0, paddingBottom: 0, flexShrink: 1 }, // margins: padding scrolls away with the text; Android's field has 4 of its own
	note: { paddingHorizontal: gutter, flexShrink: 1 },
	bar: { marginTop: 'auto', paddingTop: space.s, gap: space.xs },
	error: { paddingHorizontal: gutter },
	fix: { alignSelf: 'flex-start', marginHorizontal: gutter, marginBottom: space.s },
	row: { paddingLeft: space.xs, paddingRight: gutter },
	options: { flexGrow: 0, maxHeight: 150 },
	chips: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.s, paddingHorizontal: gutter },
	chip: { alignSelf: 'center', maxWidth: '100%' }
}));
