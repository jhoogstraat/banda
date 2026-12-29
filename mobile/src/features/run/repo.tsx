import { useState } from 'react';
import { Button } from '@expo/ui/swift-ui';
import { disabled } from '@expo/ui/swift-ui/modifiers';
import { router } from 'expo-router';
import { api } from '@/api/client';
import { projects } from '@/state/inbox';
import { Status, type Thread } from '@web/gen/banda/v1/banda_pb.js';
import { noRepo, projectName } from '@web/projects.ts';
import { Group, Sheet, TextRow } from '@/ui/form';
import { useCall } from '@/ui';
import { useSheetThread } from './sheet-thread';

/** Gives my thread without a repository one, or changes or removes one whose checkout failed. */
export function RepoSheet() {
	const { thread, loadError } = useSheetThread();
	return thread ? <RepoForm t={thread} /> : <Sheet error={loadError} />;
}

function RepoForm({ t }: { t: Thread }) {
	const { open, owner } = useSheetThread();
	const { busy, error, run } = useCall();
	// Prefilled once: a refresh of the thread doesn't type over what was changed.
	const [url, setUrl] = useState(t.repoUrl);
	const [branch, setBranch] = useState(t.baseBranch || 'main');
	const [picks, setPicks] = useState(0);
	const [known] = useState(() => projects().filter((p) => p !== noRepo));
	const working = t.status === Status.WORKING;

	const save = (repoUrl: string) =>
		run(async () => {
			await api.addRepository({ threadId: t.id, repoUrl, baseBranch: branch.trim() });
			open.refresh();
		}, { then: () => router.back() });

	return (
		<Sheet
			error={error || (owner ? '' : 'Only the owner can change the repository.')}
			action={{ title: t.repoUrl ? 'Change' : 'Add', busy, disabled: !url.trim() || working || !owner, run: () => save(url.trim()) }}
		>
			<Group title="Repository URL">
				<TextRow bare label="Repository URL" placeholder="https://github.com/org/repo.git" keyboard="url" start={url} round={picks} onChange={setUrl} />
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
				<TextRow bare label="Base branch" placeholder="main" keyboard="url" start={branch} onChange={setBranch} />
			</Group>
			{known.length > 0 && (
				<Group title="Projects">
					{known.map((p) => (
						<Button
							key={p}
							label={projectName(p)}
							systemImage={p === url ? 'checkmark' : 'folder'}
							onPress={() => {
								setUrl(p);
								setPicks(picks + 1);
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
