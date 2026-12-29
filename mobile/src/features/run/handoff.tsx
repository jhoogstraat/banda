import { useState } from 'react';
import { Picker, Text } from '@expo/ui/swift-ui';
import { tag } from '@expo/ui/swift-ui/modifiers';
import { router } from 'expo-router';
import { api } from '@/api/client';
import { useDraft } from '@/state/compose';
import { usePeople } from '@/state/inbox';
import { Status } from '@web/gen/banda/v1/banda_pb.js';
import { Group, Prose, Sheet } from '@/ui/sheet';
import { useSubmit } from '@/ui/use-submit';
import { useSheetThread } from './sheet-thread';

/** Offers my thread to a teammate, who accepts it in the chat. */
export function HandoffSheet() {
	const { id, open, thread: t, me, owner, loadError } = useSheetThread();
	const { users } = usePeople();
	const { busy, error, submit } = useSubmit();
	const [to, setTo] = useState('');
	const [note, setNote, noted] = useDraft(`${id}.handoff`);
	if (!t) return <Sheet error={loadError} />;

	const offer = () =>
		submit(async () => {
			await api.handoffOffer({ threadId: id, toUserId: to, note });
			noted();
			open.refresh();
		}, () => router.back());

	return (
		<Sheet error={error || (owner ? '' : 'Only the owner can hand off this thread.')} action={{ title: 'Hand off', busy, disabled: !to || !owner, run: offer }}>
			<Group
				note={`Once they accept, it is theirs: the agent runs on their Claude subscription with their secrets, on the same branch and checkout. ${
					t.status === Status.AWAITING_INPUT ? 'The agent first writes them a briefing.' : 'The agent isn’t idle, so it writes no briefing.'
				}`}
			>
				<Picker label="Teammate" selection={to} onSelectionChange={setTo}>
					{[{ id: '', name: 'Choose a teammate' }, ...users.filter((u) => u.id !== me?.id)].map((u) => (
						<Text key={u.id} modifiers={[tag(u.id)]}>
							{u.name}
						</Text>
					))}
				</Picker>
				<Prose value={note} onChange={setNote} placeholder="A note for them (optional)" />
			</Group>
		</Sheet>
	);
}
