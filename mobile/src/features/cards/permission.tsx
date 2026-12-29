import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { permissionOutcome } from '@web/chat-text.ts';
import type { Item } from '@web/events.ts';
import { PermissionDecision, PermissionMode, type Thread } from '@web/gen/banda/v1/banda_pb.js';
import { changedInput, editable, mayAnswer, narrowRule, ruleLabel } from '@web/permissions.ts';
import { asked, diff, input, lines, rel, text } from '@web/tools.ts';
import { api } from '@/api/client';
import { usePeople } from '@/state/inbox';
import { Button, Card, Field, Markdown, Text, type as kinds, useCall } from '@/ui';
import { Answer, Ask, Settled, Waiting } from './answer';
import { Clip } from './clip';
import { EditLines, Output } from './lines';

type Permission = Extract<Item, { kind: 'permission' }>;
const { ALLOW, ALLOW_ALWAYS, DENY } = PermissionDecision;

/**
 * The agent asking before a tool call. The owner answers, or anyone once teammates are trusted; a plan (ExitPlanMode)
 * only the owner approves, choosing how the agent works from then on. The owner may change a command or an edit before
 * allowing it, and "always allow" offers a narrower rule than the whole tool where one fits.
 */
export function PermissionCard({ item, thread }: { item: Permission; thread: Thread }) {
	const { me, name: person } = usePeople();
	const { busy, error, run } = useCall();
	const [draft, setDraft] = useState<string>();
	const { req, resolved } = item;
	const name = req.toolName;

	if (resolved)
		return (
			<Settled good={resolved.decision === ALLOW || resolved.decision === ALLOW_ALWAYS} text={permissionOutcome(name, resolved, person)}>
				<What item={item} />
			</Settled>
		);

	const plan = name === 'ExitPlanMode';
	const can = mayAnswer(thread, me?.id, name);
	const args = input(asked(item));
	const rule = narrowRule(name, args);
	const field = editable[name];
	const editing = draft !== undefined;
	const answer = (decision: PermissionDecision, more: { mode?: PermissionMode; rule?: string; message?: string } = {}) =>
		run(() => api.permissionAnswer({ threadId: thread.id, requestId: req.id, decision, updatedInputJson: decision === DENY ? '' : changedInput(name, req.inputJson, draft), ...more }), { stay: true });

	return (
		<Card waiting={can} role="group" aria-label={plan ? 'Plan' : `Permission for ${name}`}>
			<Ask icon={plan ? 'list.clipboard' : 'hand.raised'}>
				{plan ? 'The agent has a plan and asks to start working' : <>The agent asks to use <Text kind="callout" weight="700">{name}</Text></>}
			</Ask>
			{!!req.reason && !plan && (
				<Text kind="sub" tone="muted">
					{req.reason}
				</Text>
			)}
			{editing ? (
				<>
					{field !== 'command' && <Path path={args.file_path} />}
					<Field value={draft} onChangeText={setDraft} multiline autoFocus autoCapitalize="none" autoCorrect={false} spellCheck={false} smartInsertDelete={false} accessibilityLabel={field === 'command' ? 'Command' : 'New text'} style={styles.edit} />
				</>
			) : (
				<What item={item} />
			)}
			{can ? (
				<Answer
					busy={busy}
					error={error}
					no={plan ? 'Keep planning' : 'Deny'}
					hint={plan ? 'What to change (optional)' : 'Reason (optional)'}
					onNo={(message) => answer(DENY, { message })}
					more={thread.ownerId === me?.id && !!field && !editing && <Button title="Edit" icon="pencil" disabled={busy} onPress={() => setDraft(text(args[field]))} style={styles.grow} />}
				>
					{plan ? (
						<>
							<Button title="Approve, accept edits" icon="checkmark" look="attention" wide busy={busy} onPress={() => answer(ALLOW, { mode: PermissionMode.ACCEPT_EDITS })} />
							<Button title="Approve, ask before each edit" wide disabled={busy} onPress={() => answer(ALLOW, { mode: PermissionMode.ASK })} />
						</>
					) : (
						<>
							<Button title={editing ? 'Allow with changes' : 'Allow once'} icon="checkmark" look="attention" wide busy={busy} onPress={() => answer(ALLOW)} />
							{!!rule && <Button title={`Always allow ${ruleLabel(rule)}`} wide disabled={busy} onPress={() => answer(ALLOW_ALWAYS, { rule })} />}
							<Button title={`Always allow ${name} in this thread`} wide disabled={busy} onPress={() => answer(ALLOW_ALWAYS)} />
						</>
					)}
				</Answer>
			) : (
				<Waiting text={`Waiting for ${person(thread.ownerId)} to answer`} />
			)}
		</Card>
	);
}

/** What the agent wants to run or change; once answered, as it ran. */
function What({ item }: { item: Permission }) {
	const name = item.req.toolName;
	const tool = asked(item);
	const args = input(tool);
	const edits = diff(tool);
	if (name === 'ExitPlanMode' || name === 'Bash')
		return (
			<Clip height={360} more={`Show the whole ${name === 'Bash' ? 'command' : 'plan'}`}>
				{name === 'Bash' ? <Output lines={[]} prompt={text(args.command)} /> : <Markdown text={text(args.plan) || 'See the plan above.'} small />}
			</Clip>
		);
	if (!edits) return <Output lines={lines(JSON.stringify(args, null, 2))} />;
	return (
		<>
			<Path path={args.file_path} />
			<EditLines lines={edits} />
		</>
	);
}

const Path = ({ path }: { path?: unknown }) => (
	<Text kind="code" tone="muted" numberOfLines={2} ellipsizeMode="head">
		{rel(path)}
	</Text>
);

const styles = StyleSheet.create({ grow: { flexGrow: 1 }, edit: { ...kinds.code, maxHeight: 220 } });
