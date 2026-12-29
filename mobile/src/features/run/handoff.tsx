import { useState } from 'react';
import { router } from 'expo-router';
import { api } from '@/api/client';
import { useDraft } from '@/state/compose';
import { usePeople } from '@/state/inbox';
import { Status } from '@web/gen/banda/v1/banda_pb.js';
import { Group, PickRow, Prose, Sheet } from '@/ui/form';
import { useCall } from '@/ui';
import { useSheetThread } from './sheet-thread';

/** Offers my thread to a teammate, who accepts it in the chat. */
export function HandoffSheet() {
	const { id, open, thread: t, me, owner, loadError } = useSheetThread();
	const { users } = usePeople();
	const { busy, error, run } = useCall();
	const [to, setTo] = useState('');
	const [note, setNote, noted] = useDraft(`${id}.handoff`);
	if (!t) return <Sheet error={loadError} />;

	const offer = () =>
		run(async () => {
			await api.handoffOffer({ threadId: id, toUserId: to, note });
			noted();
			open.refresh();
		}, { then: () => router.back() });

	return (
		<Sheet error={error || (owner ? '' : 'Only the owner can hand off this thread.')} action={{ title: 'Hand off', busy, disabled: !to || !owner, run: offer }}>
			<Group
				note={`Once they accept, it is theirs: the agent runs on their Claude subscription with their secrets, on the same branch and checkout. ${
					t.status === Status.AWAITING_INPUT ? 'The agent first writes them a briefing.' : 'The agent isn’t idle, so it writes no briefing.'
				}`}
			>
				<PickRow label="Teammate" value={to} options={[['', 'Choose a teammate'], ...users.filter((u) => u.id !== me?.id).map((u) => [u.id, u.name] as const)]} onPick={setTo} />
				<Prose value={note} onChange={setNote} placeholder="A note for them (optional)" />
			</Group>
		</Sheet>
	);
}
