// A fake push service for web/e2e/push.spec.ts, in place of FCM, Mozilla's or Apple's: an API of the test's own
// allows its endpoints through TEST_PUSH_URL. Each request's VAPID signature (RFC 8292) is checked, and its payload
// decrypted (RFC 8291) with the private key of the device it is for, as the browser would. It also plays Expo's push
// service, which the phone app's pushes go to, in the clear.
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';

export type Pushed = { device: string; message: { title: string; body: string; href: string; kind: string }; headers: IncomingHttpHeaders; body: Buffer };

/** A message as Expo's push service takes it. */
export type Phoned = { to: string; title: string; body: string; data: { href: string; kind: string }; priority: string; collapseId: string };

/** A browser's subscription: what PushSubscribe takes, and the private key to read its pushes with. */
export class Device {
	readonly ecdh = createECDH('prime256v1');
	readonly auth = randomBytes(16);
	constructor(readonly endpoint: string) {
		this.ecdh.generateKeys();
	}
	subscription(kinds = ['asks', 'done', 'mention', 'login']) {
		return { endpoint: this.endpoint, p256dh: new Uint8Array(this.ecdh.getPublicKey()), auth: new Uint8Array(this.auth), kinds };
	}
	decrypt(body: Buffer) {
		const salt = body.subarray(0, 16);
		const idlen = body[20];
		const as = body.subarray(21, 21 + idlen);
		const data = body.subarray(21 + idlen);
		const shared = this.ecdh.computeSecret(as);
		const info = Buffer.concat([Buffer.from('WebPush: info\0'), this.ecdh.getPublicKey(), as]);
		const ikm = Buffer.from(hkdfSync('sha256', shared, this.auth, info, 32));
		const cek = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16));
		const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12));
		const d = createDecipheriv('aes-128-gcm', cek, nonce);
		d.setAuthTag(data.subarray(-16));
		const plain = Buffer.concat([d.update(data.subarray(0, -16)), d.final()]);
		if (plain.at(-1) !== 2) throw new Error('not the last record');
		return JSON.parse(plain.subarray(0, -1).toString());
	}
}

export class FakePush {
	url = '';
	/** What reached each device, in order. */
	pushed: Pushed[] = [];
	/** Requests refused: why. */
	refused: string[] = [];
	/** The status each device's endpoint answers with, 201 if not here (e.g. 410: unsubscribed). */
	status: Record<string, number> = {};
	/** What Expo's push service took, in order. */
	phoned: Phoned[] = [];
	/** What it answers for a phone's token instead of taking the message: a status, or the ticket's error. */
	tickets: Record<string, number | string> = {};
	private devices = new Map<string, Device>();
	// The API's VAPID key (Me) and who it says it is (its PUBLIC_URL): see signedBy.
	private key = new Uint8Array();
	private sub = '';
	private server = createServer((req, res) => {
		const chunks: Buffer[] = [];
		req.on('data', (c) => chunks.push(c));
		req.on('end', () => {
			const body = Buffer.concat(chunks);
			if (req.method === 'POST' && req.url === '/--/api/v2/push/send') {
				const message = JSON.parse(body.toString()) as Phoned;
				const answer = this.tickets[message.to];
				if (typeof answer === 'number') return res.writeHead(answer).end();
				if (!answer) this.phoned.push(message);
				const error = { status: 'error', message: `"${message.to}" is refused`, details: { error: answer } };
				return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: answer ? error : { status: 'ok', id: 'e2e' } }));
			}
			const device = this.devices.get(req.url ?? '');
			const why = !device ? 'no such device' : this.unsigned(req.headers);
			if (why) {
				this.refused.push(why);
				return res.writeHead(why === 'no such device' ? 404 : 403).end();
			}
			const status = this.status[req.url!] ?? 201;
			if (status === 201) this.pushed.push({ device: req.url!, message: device!.decrypt(body), headers: req.headers, body });
			res.writeHead(status).end();
		});
	});

	async start() {
		await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
		this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
		return this;
	}
	/** Expects pushes signed by this API. */
	signedBy(key: Uint8Array, sub: string) {
		Object.assign(this, { key, sub });
	}
	stop() {
		this.server.close();
	}

	device() {
		const path = `/push/${randomBytes(6).toString('hex')}`;
		const d = new Device(this.url + path);
		this.devices.set(path, d);
		return d;
	}

	/** A phone's Expo push token. */
	phone = () => `ExponentPushToken[${randomBytes(11).toString('hex')}]`;

	/** Pushes to d so far. */
	to(d: Device) {
		return this.pushed.filter((p) => this.url + p.device === d.endpoint);
	}

	// What is wrong with a request's VAPID header (RFC 8292), '' if nothing.
	private unsigned(h: IncomingHttpHeaders) {
		const m = /^vapid t=([^,]+), k=(.+)$/.exec(h.authorization ?? '');
		if (!m) return 'no vapid header';
		const [, jwt, k] = m;
		if (Buffer.from(k, 'base64url').compare(Buffer.from(this.key)) !== 0) return 'another key';
		const [head, claims, sig] = jwt.split('.');
		const pub = Buffer.from(k, 'base64url');
		const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') } });
		if (!verify('sha256', Buffer.from(`${head}.${claims}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url'))) return 'bad signature';
		const c = JSON.parse(Buffer.from(claims, 'base64url').toString());
		if (c.aud !== this.url || c.sub !== this.sub || c.exp * 1000 < Date.now() || c.exp * 1000 > Date.now() + 24 * 3600_000) return `bad claims ${JSON.stringify(c)}`;
		if (h['content-encoding'] !== 'aes128gcm' || !h.ttl) return 'bad headers';
		return '';
	}
}
