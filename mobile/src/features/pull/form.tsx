import { useEffect, useState, type ReactNode } from 'react';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Button, Label, Menu, TextField, Toggle, useNativeState } from '@expo/ui/swift-ui';
import { accessibilityLabel, autocorrectionDisabled, contentShape, disabled, frame, shapes, textInputAutocapitalization, tint } from '@expo/ui/swift-ui/modifiers';
import type { Thread } from '@web/gen/banda/v1/banda_pb.js';
import { logins, noun } from '@web/pullrequests.ts';
import { api } from '@/api/client';
import { errorText } from '@/api/error';
import { useSheetThread } from '@/features/run';
import { useDraft } from '@/state/compose';
import { useStore } from '@/state/store';
import type { OpenThread } from '@/state/thread';
import { color, type SFSymbol, useCall } from '@/ui';
import { Group, Hint, Prose, Sheet } from '@/ui/sheet';
import { forgeFix } from './forge-action';
import { useChoices } from './use-pull';

/** Opens a pull request for the thread's branch, or with `edit` changes the title and description of the one it has. */
export function PullCreateSheet() {
	const { edit } = useLocalSearchParams<{ edit?: string }>();
	const { open, thread, owner, loadError } = useSheetThread();
	if (!thread) return <Sheet error={loadError} />;
	if (!owner) return <Sheet error={`Only the thread’s owner can ${edit ? 'edit' : 'open'} its ${noun(thread.forge)}: it goes out with their token.`} />;
	return edit ? <Edit thread={thread} /> : <Create open={open} thread={thread} />;
}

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
	const reviewers = useNativeState('');
	const [asked, setAsked] = useState('');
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
				<Prose value={title} placeholder="Title" min={1} max={3} onChange={setTitle} />
			</Group>
			<Group title="Description">
				<Prose value={body} placeholder="Markdown" min={1} max={12} onChange={setBody} />
				<Toggle label="Open as a draft" isOn={draft} onIsOnChange={setDraft} modifiers={[tint(color.success)]} />
			</Group>
			<Group title="Reviewers">
				<TextField text={reviewers} onTextChange={setAsked} modifiers={[textInputAutocapitalization('never'), autocorrectionDisabled(true), accessibilityLabel('Reviewers to ask')]}>
					<Hint>{choices.reviewers.length ? 'Pick or type logins' : 'Logins, comma-separated'}</Hint>
				</TextField>
				{!!left.length && (
					<Menu label={<Row title="Add a reviewer" icon="plus" />}>
						{left.map((l) => (
							<Button
								key={l}
								label={l}
								onPress={() => {
									const next = [...logins(asked), l].join(', ');
									reviewers.set(next);
									setAsked(next);
								}}
							/>
						))}
					</Menu>
				)}
			</Group>
			{!!choices.labels.length && (
				<Group title="Labels">
					<Menu label={<Row title={labels.join(', ') || 'Add labels'} icon="tag" />}>
						{choices.labels.map((l) => (
							<Toggle key={l} label={l} isOn={labels.includes(l)} onIsOnChange={(on) => setLabels(on ? [...labels, l] : labels.filter((x) => x !== l))} />
						))}
					</Menu>
				</Group>
			)}
			<Group note={`One that is already open on ${thread.forge === 'gitlab' ? 'GitLab' : 'GitHub'} for this branch.`}>
				<Button label="Link the open one for this branch" modifiers={[disabled(busy)]} onPress={() => run(() => api.pullRequestLink({ threadId }), { then: () => router.back() })} />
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
	if (!now) return <Sheet error={loadError} fix={<Button label="Try again" onPress={() => (setLoadError(''), setTries(tries + 1))} />} />;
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
				<Prose value={title} placeholder="Title" min={1} max={3} onChange={setTitle} />
			</Group>
			<Group title="Description">
				<Prose value={body} placeholder="Markdown" min={1} max={20} onChange={setBody} />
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
				fix={fix && <Button label={fix.label} systemImage={fix.external ? 'arrow.up.right' : 'gearshape'} onPress={() => (fix.external || router.dismiss(), fix.open())} />}
			>
				{children}
			</Sheet>
		</>
	);
}

/** What opens a menu, over the row's whole width: on its own only the words would. */
const Row = ({ title, icon }: { title: string; icon: SFSymbol }) => <Label title={title} systemImage={icon} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' }), contentShape(shapes.rectangle())]} />;
