import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { permissionOutcome } from '@web/chat-text.ts';
import type { Item } from '@web/events.ts';
import { PermissionDecision, PermissionMode, type Thread } from '@web/gen/banda/v1/banda_pb.js';
import { narrowRule, ruleLabel } from '@web/permissions.ts';
import { asked, diff, input, lines, rel, text } from '@web/tools.ts';
import { api } from '@/api/client';
import { usePeople } from '@/state/inbox';
import { Button, Card, ErrorText, Field, Markdown, space, Text, type as kinds, useCall } from '@/ui';
import { Ask, Settled, WaitingFor } from './answer';
import { Clip } from './clip';
import { EditLines, Output } from './lines';

type Permission = Extract<Item, { kind: 'permission' }>;

/**
 * The agent asking before a tool call. The owner answers, or anyone once teammates are trusted; a plan (ExitPlanMode)
 * only the owner approves, choosing how the agent works from then on. The owner may change a command or an edit before
 * allowing it, and "always allow" offers a narrower rule than the whole tool where one fits.
 */
export function PermissionCard({ item, thread }: { item: Permission; thread: Thread }) {
	const { me, name: person } = usePeople();
	const { busy, error, run } = useCall();
	const [reason, setReason] = useState('');
	const [noting, setNoting] = useState(false);
	const [draft, setDraft] = useState<string>();

	const name = item.req.toolName;
	const plan = name === 'ExitPlanMode';
	const owner = thread.ownerId === me?.id;
	const can = owner || (thread.trusted && !plan);
	const args = input(asked(item));
	const rule = narrowRule(name, args);
	// The field the owner may change before allowing: the command, or the new text of an edit.
	const field = name === 'Bash' ? 'command' : name === 'Edit' ? 'new_string' : name === 'Write' ? 'content' : '';
	const editing = draft !== undefined;

	function answer(decision: PermissionDecision, { mode = PermissionMode.UNSPECIFIED, rule = '' } = {}) {
		const updatedInputJson = editing && decision !== PermissionDecision.DENY && draft !== args[field] ? JSON.stringify({ ...JSON.parse(item.req.inputJson || '{}'), [field]: draft }) : '';
		run(() => api.permissionAnswer({ threadId: thread.id, requestId: item.req.id, decision, message: reason.trim(), mode, rule, updatedInputJson }), { stay: true });
	}

	const { resolved } = item;
	if (resolved)
		return (
			<Settled good={resolved.decision === PermissionDecision.ALLOW || resolved.decision === PermissionDecision.ALLOW_ALWAYS} text={permissionOutcome(name, resolved, person)}>
				<What item={item} />
			</Settled>
		);

	return (
		<Card waiting={can} role="group" aria-label={plan ? 'Plan' : `Permission for ${name}`}>
			<Ask icon={plan ? 'list.clipboard' : 'hand.raised'}>
				{plan ? (
					'The agent has a plan and asks to start working'
				) : (
					<>
						The agent asks to use{' '}
						<Text kind="callout" weight="700">
							{name}
						</Text>
					</>
				)}
			</Ask>
			{!!item.req.reason && !plan && (
				<Text kind="sub" tone="muted">
					{item.req.reason}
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
			{!can && <WaitingFor text={`Waiting for ${person(thread.ownerId)} to answer`} />}
			{can && (
				<View style={styles.actions}>
					{plan ? (
						<>
							<Button title="Approve, accept edits" icon="checkmark" look="attention" wide busy={busy} onPress={() => answer(PermissionDecision.ALLOW, { mode: PermissionMode.ACCEPT_EDITS })} />
							<Button title="Approve, ask before each edit" wide disabled={busy} onPress={() => answer(PermissionDecision.ALLOW, { mode: PermissionMode.ASK })} />
						</>
					) : (
						<>
							<Button title={editing ? 'Allow with changes' : 'Allow once'} icon="checkmark" look="attention" wide busy={busy} onPress={() => answer(PermissionDecision.ALLOW)} />
							{!!rule && <Button title={`Always allow ${ruleLabel(rule)}`} wide disabled={busy} onPress={() => answer(PermissionDecision.ALLOW_ALWAYS, { rule })} />}
							<Button title={`Always allow ${name} in this thread`} wide disabled={busy} onPress={() => answer(PermissionDecision.ALLOW_ALWAYS)} />
						</>
					)}
					{noting && (
						<Field
							value={reason}
							onChangeText={setReason}
							autoFocus
							placeholder={plan ? 'What to change (optional)' : 'Reason (optional)'}
							accessibilityLabel="Reason"
							returnKeyType="send"
							onSubmitEditing={() => answer(PermissionDecision.DENY)}
						/>
					)}
					<View style={styles.row}>
						<Button title={plan ? 'Keep planning' : 'Deny'} icon="xmark" disabled={busy} onPress={() => answer(PermissionDecision.DENY)} style={styles.grow} />
						{!noting && <Button title="Add a note" disabled={busy} accessibilityLabel={plan ? 'Add a note on what to change' : 'Add a note to the denial'} onPress={() => setNoting(true)} style={styles.grow} />}
						{owner && !!field && !editing && <Button title="Edit" icon="pencil" disabled={busy} onPress={() => setDraft(text(args[field]))} style={styles.grow} />}
					</View>
					<ErrorText text={error} />
				</View>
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
	if (name === 'ExitPlanMode')
		return (
			<Clip height={360} more="Show the whole plan">
				<Markdown text={text(args.plan) || 'See the plan above.'} small />
			</Clip>
		);
	if (name === 'Bash')
		return (
			<Clip height={360} more="Show the whole command">
				<Output lines={[]} prompt={text(args.command)} />
			</Clip>
		);
	if (edits)
		return (
			<>
				<Path path={args.file_path} />
				<EditLines lines={edits} />
			</>
		);
	return <Output lines={lines(JSON.stringify(args, null, 2))} />;
}

const Path = ({ path }: { path?: unknown }) => (
	<Text kind="code" tone="muted" numberOfLines={2} ellipsizeMode="head">
		{rel(path)}
	</Text>
);

const styles = StyleSheet.create({
	actions: { gap: space.s },
	row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s },
	grow: { flexGrow: 1 },
	edit: { ...kinds.code, maxHeight: 220 }
});
