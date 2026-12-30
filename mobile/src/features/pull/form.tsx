import { useEffect, useState, type ReactNode } from 'react';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { forgeName } from '@web/forge.ts';
import type { Thread } from '@web/gen/banda/v1/banda_pb.js';
import { logins, noun } from '@web/pullrequests.ts';
import { api } from '@/api/client';
import { errorText } from '@/api/error';
import { useDraft } from '@/state/compose';
import { useStore } from '@/state/store';
import type { OpenThread } from '@/state/thread';
import { useCall } from '@/ui';
import { ActRow, Group, MenuRow, Prose, Sheet, SwitchRow, TextRow } from '@/ui/form';
import { threadSheet } from '@/ui/thread-gate';
import { forgeFix } from './forge-action';
import { useChoices } from './use-pull';

/** Opens a pull request for the thread's branch, or with `edit` changes the title and description of the one it has. */
export const PullCreateSheet = threadSheet(function PullCreate({ open, thread, owner }) {
	const { edit } = useLocalSearchParams<{ edit?: string }>();
	if (!owner) return <Sheet error={`Only the thread’s owner can ${edit ? 'edit' : 'open'} its ${noun(thread.forge)}: it goes out with their token.`} />;
	return edit ? <Edit thread={thread} /> : <Create open={open} thread={thread} />;
});

function Create({ open, thread }: { open: OpenThread; thread: Thread }) {
	const ready = useStore(open.state, (s) => s.live || s.offline);
	return ready ? <CreateForm open={open} thread={thread} /> : <Sheet />; // the description starts as the agent's last words
}

function CreateForm({ open, thread }: { open: OpenThread; thread: Thread }) {
	const threadId = thread.id;
	const what = noun(thread.forge);
	const [says] = useState(() => open.chat.items.findLast((i) => i.kind === 'text'));
	const [title, setTitle, titled] = useDraft(`${threadId}.pull.title`, thread.title);
	const [body, setBody, described] = useDraft(`${threadId}.pull.body`, says?.kind === 'text' ? says.text : '');
	const [draft, setDraft] = useState(false);
	const [labels, setLabels] = useState<string[]>([]);
	const [asked, setAsked] = useState('');
	const [picks, setPicks] = useState(0);
	const choices = useChoices(threadId, true);
	const { busy, error, run } = useCall();
	const create = () =>
		run(async () => {
			await api.pullRequestCreate({ threadId, title, body, draft, reviewers: logins(asked), labels });
			titled();
			described();
		}, { then: () => router.back() });
	const left = choices.reviewers.filter((l) => !logins(asked).includes(l));

	return (
		<Page title={`Open a ${what}`} action="Create" busy={busy} disabled={!title.trim()} error={error} onSubmit={create}>
			<Group note={`${thread.branch} into ${thread.baseBranch}, opened with your token.`}>
				<Prose value={title} placeholder="Title" lines={[1, 3]} onChange={setTitle} />
			</Group>
			<Group title="Description">
				<Prose value={body} placeholder="Markdown" lines={[1, 12]} onChange={setBody} />
				<SwitchRow title="Open as a draft" on={draft} onChange={setDraft} />
			</Group>
			<Group title="Reviewers">
				<TextRow bare label="Reviewers to ask" placeholder={choices.reviewers.length ? 'Pick or type logins' : 'Logins, comma-separated'} start={asked} round={picks} onChange={setAsked} />
				{!!left.length && (
					<MenuRow
						title="Add a reviewer"
						icon="plus"
						items={left.map((l) => ({
							title: l,
							run: () => {
								setAsked([...logins(asked), l].join(', '));
								setPicks(picks + 1);
							}
						}))}
					/>
				)}
			</Group>
			{!!choices.labels.length && (
				<Group title="Labels">
					<MenuRow
						title={labels.join(', ') || 'Add labels'}
						icon="tag"
						items={choices.labels.map((l) => ({ title: l, on: labels.includes(l), run: () => setLabels(labels.includes(l) ? labels.filter((x) => x !== l) : [...labels, l]) }))}
					/>
				</Group>
			)}
			<Group note={`One that is already open on ${forgeName(thread.forge)} for this branch.`}>
				<ActRow title="Link the open one for this branch" disabled={busy} onPress={() => run(() => api.pullRequestLink({ threadId }), { then: () => router.back() })} />
			</Group>
		</Page>
	);
}

function Edit({ thread }: { thread: Thread }) {
	const threadId = thread.id;
	const [now, setNow] = useState<{ title: string; body: string }>();
	const [loadError, setLoadError] = useState('');
	const [tries, setTries] = useState(0);
	useEffect(() => {
		api.pullRequestGet({ threadId }).then(
			({ pullRequest: pr }) => (pr ? setNow({ title: pr.summary?.title ?? '', body: pr.body }) : setLoadError(`This thread has no ${noun(thread.forge)}.`)),
			(e) => setLoadError(errorText(e))
		);
	}, [threadId, thread.forge, tries]);
	if (!now) return <Sheet error={loadError} fix={<ActRow title="Try again" onPress={() => (setLoadError(''), setTries(tries + 1))} />} />;
	return <EditForm thread={thread} now={now} />;
}

function EditForm({ thread, now }: { thread: Thread; now: { title: string; body: string } }) {
	const threadId = thread.id;
	const { busy, error, run } = useCall();
	const [title, setTitle, titled] = useDraft(`${threadId}.pull.edit.title`, now.title);
	const [body, setBody, described] = useDraft(`${threadId}.pull.edit.body`, now.body);
	const save = () =>
		run(async () => {
			await api.pullRequestUpdate({ threadId, title, body });
			titled();
			described();
		}, { then: () => router.back() });
	return (
		<Page title={`Edit ${noun(thread.forge)}`} action="Save" busy={busy} disabled={!title.trim()} error={error} onSubmit={save}>
			<Group>
				<Prose value={title} placeholder="Title" lines={[1, 3]} onChange={setTitle} />
			</Group>
			<Group title="Description">
				<Prose value={body} placeholder="Markdown" lines={[1, 20]} onChange={setBody} />
			</Group>
		</Page>
	);
}

type PageProps = { title: string; action: string; busy: boolean; disabled: boolean; error: string; onSubmit: () => void; children: ReactNode };

function Page({ title, action, busy, disabled, error, onSubmit, children }: PageProps) {
	const fix = forgeFix(error);
	return (
		<>
			<Stack.Screen options={{ title }} />
			<Sheet
				action={{ title: action, busy, disabled, run: onSubmit }}
				error={error}
				fix={fix && <ActRow title={fix.label} icon={fix.external ? 'arrow.up.right' : 'gearshape'} onPress={() => (fix.external || router.dismiss(), fix.open())} />}
			>
				{children}
			</Sheet>
		</>
	);
}
