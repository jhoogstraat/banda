import { Code, ConnectError, createClient, type Interceptor } from '@connectrpc/connect';
import { createConnectTransport } from '@connectrpc/connect-web';
import { fetch } from 'expo/fetch';
import { SettingsService, ThreadService, UserService } from '@web/gen/banda/v1/banda_pb.js';
import { authHeaders, forgetSession, server, session } from './session';

// The session ended (revoked on another device, or its 30 days are over): back to the sign-in page. A call sent with
// an earlier session says nothing about the current one.
const signedOut: Interceptor = (next) => async (req) => {
	const token = session.get().current?.token;
	const check = (e: unknown) => {
		if (ConnectError.from(e).code === Code.Unauthenticated && token === session.get().current?.token) forgetSession(true);
		return e;
	};
	try {
		const res = await next(req);
		return res.stream ? { ...res, message: watched(res.message, check) } : res;
	} catch (e) {
		throw check(e);
	}
};

/** A stream fails while it is read, not when it is opened. */
async function* watched<T>(messages: AsyncIterable<T>, check: (e: unknown) => unknown) {
	try {
		for await (const m of messages) yield m; // Hermes' `yield*` throws an error of its own in place of the stream's
	} catch (e) {
		throw check(e);
	}
}

// expo/fetch streams response bodies, which React Native's own fetch doesn't. The server's address is known only once
// signed in, so it is added per call. No cookies: the token alone says who calls.
const send = ((url: string, init: RequestInit) => {
	const headers = new Headers(init.headers);
	for (const [k, v] of Object.entries(authHeaders())) headers.set(k, v);
	return fetch(server() + url, { ...init, headers, credentials: 'omit' } as Parameters<typeof fetch>[1]);
}) as unknown as typeof globalThis.fetch;

const transport = createConnectTransport({ baseUrl: '', fetch: send, interceptors: [signedOut] });
export const api = createClient(ThreadService, transport);
export const userApi = createClient(UserService, transport);
export const settingsApi = createClient(SettingsService, transport);

/** The sentence for a failed call, the API's or iOS's, without what Connect and fetch put in front. */
export const errorText = (e: unknown) => (e instanceof ConnectError ? e.rawMessage : e instanceof Error ? e.message : String(e)).replace(/^fetch failed: /, '');
