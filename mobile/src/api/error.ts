import { ConnectError } from '@connectrpc/connect';

/** The sentence for a failed call, the API's or iOS's, without what Connect and fetch put in front. */
export const errorText = (e: unknown) => (e instanceof ConnectError ? e.rawMessage : e instanceof Error ? e.message : String(e)).replace(/^fetch failed: /, '');
