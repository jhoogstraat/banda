import { Alert } from 'react-native';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import { api } from '@/api/client';
import { errorText } from '@/api/error';
import type { Thread } from '@web/gen/banda/v1/banda_pb.js';
import { haptic } from '@/ui/haptics';
import { assume } from './inbox';
import { openThread } from './thread';

/** Puts a thread away, from the list or its own menu: shown at once, taken back when it fails. */
async function put(t: Thread, change: Partial<Pick<Thread, 'settled' | 'snoozedUntil'>>, failed: string) {
	const show = (change: Partial<Thread>) => {
		assume(t.id, change);
		openThread(t.id)?.assume(change);
	};
	show(change);
	haptic.done();
	try {
		await api.setView({ threadId: t.id, ...change });
	} catch (e) {
		show({ settled: t.settled, snoozedUntil: t.snoozedUntil });
		Alert.alert(failed, errorText(e));
	}
}

export const settle = (t: Thread) => put(t, { settled: !t.settled }, t.settled ? 'It wasn’t unsettled' : 'It wasn’t settled');
/** Snoozes until `until`, or ends the snooze without one. */
export const snooze = (t: Thread, until = new Date(0)) => put(t, { snoozedUntil: timestampFromDate(until) }, 'It wasn’t snoozed');
