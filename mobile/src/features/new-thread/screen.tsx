import { useCallback, useEffect, useRef, type ComponentRef } from 'react';
import { Alert, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '@/api/client';
import { attachFrom, removeFile, retryUpload } from '@/state/attach';
import { composeOf } from '@/state/compose';
import { openInstead, openTab } from '@/state/links';
import { useStore } from '@/state/store';
import { AttachMenu, Attachments, Button, Chip, color, ErrorText, gutter, haptic, IconButton, Note, space, Text, type } from '@/ui';
import { leaveFor } from '@/ui/sheet';
import { useSubmit } from '@/ui/use-submit';
import { PermissionMode } from '@web/gen/banda/v1/banda_pb.js';
import { efforts, models, raceTries, tryOptions } from '@web/options.ts';
import { permissionModes } from '@web/permissions.ts';
import { profileLabels, profileName } from '@web/profiles.ts';
import { noRepo, projectName } from '@web/projects.ts';
import { choices, remember, startOver, useChoices } from './choices';
import { OptionMenu } from './option-menu';

/** A new thread is an empty chat: the first message creates it. */
export function NewThreadScreen() {
	const c = useChoices();
	const { set } = choices;
	const { repo } = useLocalSearchParams<{ repo?: string }>();
	const insets = useSafeAreaInsets();
	const header = useHeaderHeight();
	const box = composeOf('new');
	const { text, files } = useStore(box, (s) => s);
	const keyboard = useReanimatedKeyboardAnimation();
	const aboveKeyboard = useAnimatedStyle(() => ({ paddingBottom: Math.max(-keyboard.height.get(), insets.bottom) + space.s }));
	const input = useRef<ComponentRef<typeof TextInput>>(null);
	const { busy, error, setError, submit } = useSubmit();

	// /new?repo=<url> starts on that repository, from a project's own button.
	useEffect(() => void startOver(repo), [repo]);
	// Writing goes on after the repository was picked.
	useFocusEffect(useCallback(() => input.current?.focus(), []));

	const uploading = files.some((f) => !f.sent);

	function start() {
		if (uploading || !text.trim()) return;
		if (!c.repoUrl) {
			haptic.failed();
			return setError('Choose a repository first.');
		}
		const shared = {
			repoUrl: c.repoUrl === noRepo ? '' : c.repoUrl,
			baseBranch: c.baseBranch,
			prompt: text,
			permissionMode: permissionModes[c.permissions] ?? PermissionMode.BYPASS,
			profile: profileName(c.profile),
			attachments: files.map((f) => f.sent!)
		};
		submit(
			async () => {
				const race = raceTries(c.tries, c.model, c.effort);
				const threads = race.length > 1 ? (await api.race({ ...shared, tries: race })).threads : [(await api.createThread({ ...shared, model: c.model, effort: c.effort })).thread!];
				remember(c);
				if (box.get().text === text) box.set({ text: '', files: [] }); // else the page was closed, and the next task begun
				return threads;
			},
			(threads) => leaveFor(threads.length > 1 ? `/compare?race=${threads[0].raceId}` : `/t/${threads[0].id}`)
		);
	}

	const branch = () =>
		Alert.prompt('Base branch', 'The thread’s own branch starts from it.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Use', isPreferred: true, onPress: (b?: string) => b?.trim() && set({ baseBranch: b.trim() }) }], 'plain-text', c.baseBranch);

	return (
		<Animated.View style={[styles.page, { paddingTop: header }, aboveKeyboard]}>
			<Stack.Toolbar placement="left">
				<Stack.Toolbar.Button icon="xmark" accessibilityLabel="Close" onPress={() => router.back()} />
			</Stack.Toolbar>
			{!!c.connect && (
				<View style={styles.connect}>
					<Note icon="powerplug" text="Connect Claude Code to start a thread." style={styles.fill} />
					<Button small title={c.connect === 'key' ? 'Add an API key' : 'Connect'} onPress={() => openInstead('/settings/claude')} />
				</View>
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
				selectionColor={color.fg}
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
						label={c.repoUrl ? projectName(c.repoUrl) : 'Choose repository'}
						trailing="chevron.right"
						onPress={() => !busy && router.push('/new/repo')}
						accessibilityLabel={`Repository: ${c.repoUrl ? projectName(c.repoUrl) : 'none chosen'}`}
						style={styles.chip}
					/>
					{c.repoUrl !== noRepo && <Chip icon="arrow.triangle.branch" label={c.baseBranch} onPress={branch} accessibilityLabel={`Base branch: ${c.baseBranch}`} style={styles.chip} />}
					<OptionMenu label="Model" icon="cpu" value={c.model} options={models} onChange={(model) => set({ model })} short={(m) => m.replace(/^claude-/, '')} />
					<OptionMenu label="Effort" icon="brain" value={c.effort} options={efforts} onChange={(effort) => set({ effort })} />
					<OptionMenu label="Profile" icon="person.text.rectangle" value={c.profile} options={profileLabels} onChange={(profile) => set({ profile })} />
					<OptionMenu label="Permissions" icon="shield" value={c.permissions} options={Object.keys(permissionModes)} onChange={(permissions) => set({ permissions })} />
					<OptionMenu label="Try N ways" icon="flag.checkered" value={c.tries} options={tryOptions} onChange={(tries) => set({ tries })} />
				</ScrollView>
				<View style={styles.row}>
					<AttachMenu disabled={busy} onPick={async (source) => setError(await attachFrom(box, source))} />
					<View style={styles.fill} />
					<IconButton icon="arrow.up" label="Start the thread" look="filled" size={17} busy={busy} disabled={!text.trim() || uploading} onPress={start} />
				</View>
			</View>
		</Animated.View>
	);
}

const styles = StyleSheet.create({
	page: { flex: 1 },
	fill: { flex: 1 },
	connect: { flexDirection: 'row', alignItems: 'center', gap: space.s, marginHorizontal: gutter, marginTop: space.s, paddingLeft: space.m, padding: space.s, borderRadius: 14, borderCurve: 'continuous', backgroundColor: color.muted },
	input: { ...type.body, lineHeight: undefined, color: color.fg, marginHorizontal: gutter, marginTop: space.m, marginBottom: space.s, paddingTop: 0, paddingBottom: 0, flexShrink: 1 }, // margins: padding scrolls away with the text
	note: { paddingHorizontal: gutter, flexShrink: 1 },
	bar: { marginTop: 'auto', paddingTop: space.s, gap: space.xs },
	error: { paddingHorizontal: gutter },
	fix: { alignSelf: 'flex-start', marginHorizontal: gutter, marginBottom: space.s },
	row: { flexDirection: 'row', alignItems: 'center', gap: space.s, paddingHorizontal: space.m },
	options: { flexGrow: 0, maxHeight: 150 },
	chips: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.s, paddingHorizontal: space.m },
	chip: { alignSelf: 'center', maxWidth: '100%' }
});
