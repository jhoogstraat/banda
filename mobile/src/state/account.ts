import * as Notifications from 'expo-notifications';
import { userApi } from '@/api/client';
import { errorText } from '@/api/error';
import { forgetSession, session } from '@/api/session';
import { confirm } from '@/ui/confirm';
import { clearCompose } from './compose';
import { clearInbox } from './inbox';
import { keepFor } from './prefs';
import { clearSettings } from './settings';
import { team } from './team';
import { closeThreads } from './thread';

/** Signs this phone out: ends its session on the server first, so the token is worth nothing afterwards and its pushes stop. */
export async function signOut() {
	const id = session.get().current?.id;
	try {
		if (id) await userApi.revokeAppSession({ id });
	} catch (e) {
		if (!session.get().current) return; // the server had ended it already
		const body = `${errorText(e)}. Signing out here only forgets the sign-in on this phone; it stays valid until it expires or you end it under Phones in Settings on the web.`;
		if (!(await confirm('Banda didn’t end the session', body, 'Sign out here', true))) return;
	}
	forgetSession();
}

/** Forgets what the last person saw. Runs when a session is gone, however it ended. */
export function clearState() {
	closeThreads();
	clearCompose();
	clearInbox();
	clearSettings();
	team.set({ board: undefined });
	Notifications.dismissAllNotificationsAsync().catch(() => {});
}

// Whoever signs in again finds their drafts; someone else's aren't theirs to find.
function keep() {
	const s = session.get().current;
	if (s) keepFor(`${s.server} ${s.user}`);
}
keep();
session.subscribe(keep);
