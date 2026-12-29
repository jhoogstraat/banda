import { Button, HStack, Spacer, Text } from '@expo/ui/swift-ui';
import { accessibilityLabel, buttonStyle, font, foregroundStyle, labelStyle } from '@expo/ui/swift-ui/modifiers';
import { api } from '@/api/client';
import { inbox } from '@/state/inbox';
import { useStore } from '@/state/store';
import { color, useCall } from '@/ui';
import type { Thread } from '@web/gen/banda/v1/banda_pb.js';
import { efforts, models } from '@web/options.ts';
import { permissionLabel, permissionModes, ruleLabel } from '@web/permissions.ts';
import { profileLabel, profileLabels, profileName, profiles } from '@web/profiles.ts';
import { Group, Line, PickRow, Sheet, SwitchRow } from '@/ui/form';
import { threadSheet } from '@/ui/thread-gate';

/** How a thread's agent runs: the owner changes it, everyone else sees it. */
export const RunSheet = threadSheet(function Run({ open, thread: t, owner }) {
	const threadId = t.id;
	const teamIdentity = useStore(inbox, (s) => s.teamIdentity);
	const { error, run } = useCall(open.refresh);

	/** Shows a change at once; the thread loaded after a failed call takes it back. */
	function apply(change: Partial<Thread>, call: () => Promise<unknown>) {
		open.assume(change);
		run(call, { always: true });
	}
	const agent = (change: { model?: string; effort?: string; profile?: string }) => apply(change, () => api.setAgentSettings({ threadId, ...change }));
	const mayRevoke = owner || t.trusted;
	const profile = profileLabel(t.profile);
	const permissions = permissionLabel(t.permissionMode);

	return (
		<Sheet error={error}>
			<Group title="Agent" note={[profiles.find((p) => p.label === profile)?.note, owner && 'A change applies once the agent’s turns have ended.'].filter(Boolean).join(' ')}>
				{owner ? (
					<>
						<PickRow label="Model" value={t.model} options={models} onPick={(model) => agent({ model })} />
						<PickRow label="Effort" value={t.effort} options={efforts} onPick={(effort) => agent({ effort })} />
						<PickRow label="Profile" value={profile} options={profileLabels} onPick={(label) => agent({ profile: profileName(label) })} />
					</>
				) : (
					<>
						<Line title="Model" value={t.model} />
						<Line title="Effort" value={t.effort} />
						<Line title="Profile" value={profile} />
					</>
				)}
			</Group>
			<Group title="Permissions" note={owner ? 'What the agent asks for before it does it. A change applies at once.' : undefined}>
				{owner ? (
					<PickRow
						label="Mode"
						value={permissions}
						options={Object.keys(permissionModes)}
						onPick={(label) => apply({ permissionMode: permissionModes[label] }, () => api.permissionSetMode({ threadId, mode: permissionModes[label] }))}
					/>
				) : (
					<Line title="Mode" value={permissions} />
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
									onPress={() => apply({ allowedTools: t.allowedTools.filter((r) => r !== rule) }, () => api.permissionRevoke({ threadId, rule }))}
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
						<SwitchRow
							title="Run on the team's Console account"
							note={t.teamIdentity ? 'Teammates can run the agent here' : 'Runs on your own Claude login'}
							on={t.teamIdentity}
							onChange={(on) => apply({ teamIdentity: on }, () => api.setTeamIdentity({ threadId, on }))}
						/>
					)}
					{t.teammateTurns && (
						<SwitchRow
							title="Teammates can run the agent"
							note={t.trusted ? 'Their @agent posts run right away' : 'Their @agent posts wait for your approval'}
							on={t.trusted}
							onChange={(trusted) => apply({ trusted }, () => api.trust({ threadId, trusted }))}
						/>
					)}
				</Group>
			)}
		</Sheet>
	);
});
