import { useState } from 'react';
import { api } from '@/api/client';
import { attachFrom, removeFile, retryUpload, type Source } from '@/state/attach';
import { composeOf } from '@/state/compose';
import { useStore } from '@/state/store';
import { sources, useCall } from '@/ui';
import { profileOptions, profiles } from '@web/profiles.ts';
import { Group, ItemRow, leaveFor, MenuRow, PickRow, Prose, Sheet } from '@/ui/form';
import { threadSheet } from '@/ui/thread-gate';

/** Starts a sub-thread of a thread, with its first prompt. */
export const SpawnSheet = threadSheet(function Spawn({ thread: t, owner }) {
	const { busy, error, setError, run } = useCall();
	const box = composeOf(`${t.id}.spawn`);
	const { text, files } = useStore(box, (s) => s);
	const [picked, setPicked] = useState('');
	const profile = picked || t.profile || profiles[0].name; // starts at the parent's, as in the API

	const spawn = () =>
		run(
			async () => {
				const { threads } = await api.createThreads({ parentId: t.id, prompt: text, profile, attachments: files.map((f) => f.sent!) });
				if (box.get().text === text) box.set({ text: '', files: [] });
				return threads[0].id;
			},
			{ then: (child) => leaveFor(`/t/${child}`) }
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
				<PickRow label="Profile" value={profile} options={profileOptions} onPick={setPicked} />
			</Group>
			<Group>
				{files.map((f) => (
					<ItemRow
						key={f.key}
						title={f.name}
						icon={f.mediaType.startsWith('image/') ? 'photo' : 'doc.text'}
						busy={!f.sent}
						retry={f.error ? () => retryUpload(box, f) : undefined}
						removes={`Remove ${f.name}`}
						onRemove={() => removeFile(box, f.key)}
					/>
				))}
				<MenuRow title="Attach images or text files" icon="paperclip" items={sources(add)} />
			</Group>
		</Sheet>
	);
});
