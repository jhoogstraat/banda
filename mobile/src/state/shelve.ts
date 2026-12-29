import { Alert } from 'react-native';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import { api } from '@/api/client';
import { errorText } from '@/api/error';
import type { Thread } from '@web/gen/banda/v1/banda_pb.js';
import { haptic } from '@/ui/haptics';
import { assume } from './inbox';
import { openThread } from './thread';

// Putting a thread away, from the list or its own menu: shown at once, taken back when it fails.

function show(id: string, change: Partial<Thread>) {
	assume(id, change);
	openThread(id)?.assume(change);
}

export async function settle(t: Thread) {
	const settled = !t.settled;
	show(t.id, { settled });
	haptic.done();
	try {
		await api.setView({ threadId: t.id, settled });
	} catch (e) {
		show(t.id, { settled: t.settled });
		Alert.alert(settled ? 'It wasn’t settled' : 'It wasn’t unsettled', errorText(e));
	}
}

/** Snoozes until `until`, or ends the snooze without one. */
export async function snooze(t: Thread, until?: Date) {
	const snoozedUntil = until && timestampFromDate(until);
	show(t.id, { snoozedUntil });
	haptic.done();
	try {
		await api.setView({ threadId: t.id, snoozedUntil: timestampFromDate(until ?? new Date(0)) });
	} catch (e) {
		show(t.id, { snoozedUntil: t.snoozedUntil });
		Alert.alert('It wasn’t snoozed', errorText(e));
	}
}
