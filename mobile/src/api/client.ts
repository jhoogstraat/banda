import { createClient, type Interceptor } from '@connectrpc/connect';
import { createConnectTransport } from '@connectrpc/connect-web';
import { fetch } from 'expo/fetch';
import { contract } from '@web/contract.ts';
import { SettingsService, ThreadService, UserService } from '@web/gen/banda/v1/banda_pb.js';
import { refusal } from './error';
import { authHeaders, forgetSession, server, session } from './session';

// The session ended (revoked on another device, or its 30 days are over): back to the sign-in page. Or the app is too old
// for the server: it says so, until a call works again. A call sent with an earlier session says nothing about the current one.
const refused: Interceptor = (next) => async (req) => {
	const token = session.get().current?.token;
	const check = (e?: unknown) => {
		if (token !== session.get().current?.token) return e;
		const why = e && refusal(e);
		if (why === 'signedOut') forgetSession(true);
		else if (why || !e) session.set({ outdated: !!why });
		return e;
	};
	try {
		const res = await next(req);
		if (res.stream) return { ...res, message: watched(res.message, check) };
		check();
		return res;
	} catch (e) {
		throw check(e);
	}
};

/** A stream fails while it is read, not when it is opened. */
async function* watched<T>(messages: AsyncIterable<T>, check: (e?: unknown) => unknown) {
	try {
		// Not `yield*`: Hermes' throws an error of its own in place of the stream's.
		for await (const m of messages) {
			check();
			yield m;
		}
	} catch (e) {
		throw check(e);
	}
}

// expo/fetch streams response bodies, which React Native's own fetch doesn't. The server's address is known only once
// signed in, so it is added per call. No cookies: the token alone says who calls.
const send = ((url: string, init: RequestInit) => {
	const headers = new Headers(init.headers);
	for (const [k, v] of Object.entries(authHeaders())) headers.set(k, v);
	headers.set(...contract);
	return fetch(server() + url, { ...init, headers, credentials: 'omit' } as Parameters<typeof fetch>[1]);
}) as unknown as typeof globalThis.fetch;

const transport = createConnectTransport({ baseUrl: '', fetch: send, interceptors: [refused] });
export const api = createClient(ThreadService, transport);
export const userApi = createClient(UserService, transport);
export const settingsApi = createClient(SettingsService, transport);
