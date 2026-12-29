import { Code, ConnectError } from '@connectrpc/connect';

/** The sentence for a failed call, the API's or iOS's, without what Connect and fetch put in front. */
export const errorText = (e: unknown) => (e instanceof ConnectError ? e.rawMessage : e instanceof Error ? e.message : String(e)).replace(/^fetch failed: /, '');

/** What a refused call says about this phone: its session ended, or the app is too old for the server, which leaves the session as it is. */
export function refusal(e: unknown) {
	const { code, rawMessage } = ConnectError.from(e);
	if (code === Code.Unauthenticated) return 'signedOut';
	// Other calls fail with this code too, each for a reason of its own.
	if (code === Code.FailedPrecondition && rawMessage.startsWith('Update the Banda app')) return 'outdated';
}
