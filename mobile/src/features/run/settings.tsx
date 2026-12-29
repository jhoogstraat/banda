import { useState } from 'react';
import { Button, HStack, LabeledContent, Spacer, Text, Toggle } from '@expo/ui/swift-ui';
import { accessibilityLabel, buttonStyle, font, foregroundStyle, labelStyle, tint } from '@expo/ui/swift-ui/modifiers';
import { api } from '@/api/client';
import { inbox } from '@/state/inbox';
import { useStore } from '@/state/store';
import { color, haptic } from '@/ui';
import type { Thread } from '@web/gen/banda/v1/banda_pb.js';
import { efforts, models } from '@web/options.ts';
import { permissionLabel, permissionModes, ruleLabel } from '@web/permissions.ts';
import { profileLabel, profileLabels, profileName, profiles } from '@web/profiles.ts';
import { Choice, Group, Sheet } from '@/ui/sheet';
import { useSheetThread } from './sheet-thread';

/** How a thread's agent runs: the owner changes it, everyone else sees it. */
export function RunSheet() {
	const { id, open, thread: t, owner, loadError } = useSheetThread();
	const teamIdentity = useStore(inbox, (s) => s.teamIdentity);
	const [error, setError] = useState('');
	if (!t) return <Sheet error={loadError} />;

	/** Shows a change at once; the thread loaded after a failed call takes it back. */
	async function apply(change: Partial<Thread>, call: Promise<unknown>) {
		haptic.pick();
		open.assume(change);
		const ok = await open.act(call);
		setError(ok ? '' : open.state.get().error);
		if (!ok) haptic.failed();
	}
	const agent = (change: { model?: string; effort?: string; profile?: string }) => apply(change, api.setAgentSettings({ threadId: id, ...change }));
	const mayRevoke = owner || t.trusted;
	const profile = profileLabel(t.profile);
	const permissions = permissionLabel(t.permissionMode);

	return (
		<Sheet error={error}>
			<Group title="Agent" note={[profiles.find((p) => p.label === profile)?.note, owner && 'A change applies once the agent’s turns have ended.'].filter(Boolean).join(' ')}>
				{owner ? (
					<>
						<Choice label="Model" value={t.model} options={models} onChange={(model) => agent({ model })} />
						<Choice label="Effort" value={t.effort} options={efforts} onChange={(effort) => agent({ effort })} />
						<Choice label="Profile" value={profile} options={profileLabels} onChange={(label) => agent({ profile: profileName(label) })} />
					</>
				) : (
					<>
						<Value label="Model" value={t.model} />
						<Value label="Effort" value={t.effort} />
						<Value label="Profile" value={profile} />
					</>
				)}
			</Group>
			<Group title="Permissions" note={owner ? 'What the agent asks for before it does it. A change applies at once.' : undefined}>
				{owner ? (
					<Choice
						label="Mode"
						value={permissions}
						options={Object.keys(permissionModes)}
						onChange={(label) => apply({ permissionMode: permissionModes[label] }, api.permissionSetMode({ threadId: id, mode: permissionModes[label] }))}
					/>
				) : (
					<Value label="Mode" value={permissions} />
				)}
			</Group>
			{t.allowedTools.length > 0 && (
				<Group title="Runs without asking">
					{t.allowedTools.map((rule) => (
						<HStack key={rule}>
							<Text modifiers={[font({ textStyle: 'subheadline', design: 'monospaced' })]}>{ruleLabel(rule)}</Text>
							<Spacer />
							{mayRevoke && (
								<Button
									label="Remove"
									systemImage="xmark.circle.fill"
									onPress={() => apply({ allowedTools: t.allowedTools.filter((r) => r !== rule) }, api.permissionRevoke({ threadId: id, rule }))}
									modifiers={[labelStyle('iconOnly'), buttonStyle('borderless'), foregroundStyle(color.mutedFg), accessibilityLabel(`Stop allowing ${ruleLabel(rule)}`)]}
								/>
							)}
						</HStack>
					))}
				</Group>
			)}
			{owner && (teamIdentity || t.teammateTurns) && (
				<Group title="Team">
					{teamIdentity && (
						<Switch
							title="Run on the team's Console account"
							note={t.teamIdentity ? 'Teammates can run the agent here' : 'Runs on your own Claude login'}
							on={t.teamIdentity}
							onChange={(on) => apply({ teamIdentity: on }, api.setTeamIdentity({ threadId: id, on }))}
						/>
					)}
					{t.teammateTurns && (
						<Switch
							title="Teammates can run the agent"
							note={t.trusted ? 'Their @agent posts run right away' : 'Their @agent posts wait for your approval'}
							on={t.trusted}
							onChange={(trusted) => apply({ trusted }, api.trust({ threadId: id, trusted }))}
						/>
					)}
				</Group>
			)}
		</Sheet>
	);
}

const Value = ({ label, value }: { label: string; value: string }) => (
	<LabeledContent label={label}>
		<Text modifiers={[foregroundStyle(color.mutedFg)]}>{value}</Text>
	</LabeledContent>
);

const Switch = ({ title, note, on, onChange }: { title: string; note: string; on: boolean; onChange: (on: boolean) => void }) => (
	<Toggle isOn={on} onIsOnChange={onChange} modifiers={[tint(color.success)]}>
		<Text>{title}</Text>
		<Text>{note}</Text>
	</Toggle>
);
