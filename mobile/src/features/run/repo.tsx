import { useState } from 'react';
import { Button, TextField, useNativeState } from '@expo/ui/swift-ui';
import { accessibilityLabel, autocorrectionDisabled, disabled, keyboardType, textInputAutocapitalization } from '@expo/ui/swift-ui/modifiers';
import { router } from 'expo-router';
import { api } from '@/api/client';
import { projects } from '@/state/inbox';
import { Status, type Thread } from '@web/gen/banda/v1/banda_pb.js';
import { noRepo, projectName } from '@web/projects.ts';
import { Group, Hint, Sheet } from '@/ui/sheet';
import { useSubmit } from '@/ui/use-submit';
import { useSheetThread } from './sheet-thread';

/** Gives my thread without a repository one, or changes or removes one whose checkout failed. */
export function RepoSheet() {
	const { thread, loadError } = useSheetThread();
	return thread ? <RepoForm t={thread} /> : <Sheet error={loadError} />;
}

const address = [keyboardType('url'), textInputAutocapitalization('never'), autocorrectionDisabled()];

function RepoForm({ t }: { t: Thread }) {
	const { open, owner } = useSheetThread();
	const { busy, error, submit } = useSubmit();
	// Prefilled once: a refresh of the thread doesn't type over what was changed.
	const [url, setUrl] = useState(t.repoUrl);
	const [branch, setBranch] = useState(t.baseBranch || 'main');
	const urlField = useNativeState(url);
	const branchField = useNativeState(branch);
	const [known] = useState(() => projects().filter((p) => p !== noRepo));
	const working = t.status === Status.WORKING;

	const save = (repoUrl: string) =>
		submit(async () => {
			await api.addRepository({ threadId: t.id, repoUrl, baseBranch: branch.trim() });
			open.refresh();
		}, () => router.back());

	return (
		<Sheet
			error={error || (owner ? '' : 'Only the owner can change the repository.')}
			action={{ title: t.repoUrl ? 'Change' : 'Add', busy, disabled: !url.trim() || working || !owner, run: () => save(url.trim()) }}
		>
			<Group title="Repository URL">
				<TextField text={urlField} onTextChange={setUrl} modifiers={[...address, accessibilityLabel('Repository URL')]}>
					<Hint>https://github.com/org/repo.git</Hint>
				</TextField>
			</Group>
			<Group
				title="Base branch"
				note={
					working
						? 'The agent is working: add it once its turn has ended.'
						: t.repoUrl
							? 'Its checkout failed and left the agent’s folder untouched. Correct the URL or base branch to try again, or remove the repository to go on without one.'
							: 'The environment restarts with the agent’s folder as a checkout of this thread’s own branch. The files already in it are kept as uncommitted changes, and from then on its work is pushed like any thread’s.'
				}
			>
				<TextField text={branchField} onTextChange={setBranch} modifiers={[...address, accessibilityLabel('Base branch')]}>
					<Hint>main</Hint>
				</TextField>
			</Group>
			{known.length > 0 && (
				<Group title="Projects">
					{known.map((p) => (
						<Button
							key={p}
							label={projectName(p)}
							systemImage={p === url ? 'checkmark' : 'folder'}
							onPress={() => {
								urlField.value = p;
								setUrl(p);
							}}
						/>
					))}
				</Group>
			)}
			{!!t.repoUrl && (
				<Group>
					<Button label="Remove the repository" role="destructive" onPress={() => save('')} modifiers={[disabled(busy || working || !owner)]} />
				</Group>
			)}
		</Sheet>
	);
}
