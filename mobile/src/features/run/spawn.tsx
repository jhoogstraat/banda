import { useState } from 'react';
import { Button, HStack, Label, Menu, ProgressView, Spacer } from '@expo/ui/swift-ui';
import { accessibilityLabel, buttonStyle, foregroundStyle, labelStyle } from '@expo/ui/swift-ui/modifiers';
import { api } from '@/api/client';
import { attachFrom, removeFile, retryUpload, type Source } from '@/state/attach';
import { composeOf } from '@/state/compose';
import { useStore } from '@/state/store';
import { color } from '@/ui';
import { profileLabel, profileLabels, profileName } from '@web/profiles.ts';
import { Choice, Group, leaveFor, Prose, Sheet } from '@/ui/sheet';
import { useSubmit } from '@/ui/use-submit';
import { useSheetThread } from './sheet-thread';

/** Starts a sub-thread of a thread, with its first prompt. */
export function SpawnSheet() {
	const { id, thread: t, owner, loadError } = useSheetThread();
	const { busy, error, setError, submit } = useSubmit();
	const box = composeOf(`${id}.spawn`);
	const { text, files } = useStore(box, (s) => s);
	const [picked, setPicked] = useState('');
	if (!t) return <Sheet error={loadError} />;
	const profile = picked || profileLabel(t.profile); // starts at the parent's, as in the API

	const spawn = () =>
		submit(
			async () => {
				const { threads } = await api.createThreads({ parentId: id, prompt: text, profile: profileName(profile), attachments: files.map((f) => f.sent!) });
				if (box.get().text === text) box.set({ text: '', files: [] });
				return threads[0].id;
			},
			(child) => leaveFor(`/t/${child}`)
		);
	const add = async (source: Source) => setError(await attachFrom(box, source));

	return (
		<Sheet error={error || files.find((f) => f.error)?.error} action={{ title: 'Spawn', busy, disabled: !text.trim() || files.some((f) => !f.sent), run: spawn }}>
			<Group
				note={[
					t.repoUrl
						? `A new agent in its own sandbox. It starts from ${t.branch} if that was pushed, else from ${t.baseBranch}, and reports back here when it finishes.`
						: 'A new agent in its own sandbox, without a repository like this thread. It reports back here when it finishes.',
					!owner && 'It is yours and runs on your Claude subscription.'
				]
					.filter(Boolean)
					.join(' ')}
			>
				<Prose value={text} onChange={(text) => box.set({ text })} placeholder="What should it work on?" focus />
			</Group>
			<Group>
				<Choice label="Profile" value={profile} options={profileLabels} onChange={setPicked} />
			</Group>
			<Group>
				{files.map((f) => (
					<HStack key={f.key}>
						<Label title={f.name} systemImage={f.mediaType.startsWith('image/') ? 'photo' : 'doc.text'} />
						<Spacer />
						{f.error ? <Button label="Try again" onPress={() => retryUpload(box, f)} modifiers={[buttonStyle('borderless')]} /> : !f.sent && <ProgressView />}
						<Button
							label="Remove"
							systemImage="xmark.circle.fill"
							onPress={() => removeFile(box, f.key)}
							modifiers={[labelStyle('iconOnly'), buttonStyle('borderless'), foregroundStyle(color.mutedFg), accessibilityLabel(`Remove ${f.name}`)]}
						/>
					</HStack>
				))}
				<Menu label="Attach images or text files" systemImage="paperclip">
					<Button label="Photo library" systemImage="photo.on.rectangle" onPress={() => add('photos')} />
					<Button label="Camera" systemImage="camera" onPress={() => add('camera')} />
					<Button label="Files" systemImage="folder" onPress={() => add('files')} />
				</Menu>
			</Group>
		</Sheet>
	);
}
