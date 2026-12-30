// What the suite asks deploy/fakekube most, in the Kubernetes API itself: a kubectl takes ten times as long, and hundreds
// of them a good part of a run. On kind, which wants a login, it is kubectl for everything.

const CLUSTER = process.env.E2E_CLUSTER;

const kinds: Record<string, [api: string, resource: string]> = {
	pod: ['api/v1', 'pods'],
	pvc: ['api/v1', 'persistentvolumeclaims'],
	secret: ['api/v1', 'secrets'],
	sandbox: ['apis/agents.x-k8s.io/v1beta1', 'sandboxes']
};
const url = (ns: string, kind: string, name: string) => `${CLUSTER}/${kinds[kind][0]}/namespaces/${ns}/${kinds[kind][1]}/${name}`;

/** An object, null if there is none; undefined if kubectl has to say. */
export async function read(ns: string, kind: string, name: string) {
	if (!CLUSTER || !kinds[kind]) return;
	const r = await fetch(url(ns, kind, name));
	if (r.status === 404) return null;
	if (!r.ok) throw new Error(`${kind}/${name}: ${await r.text()}`);
	return r.json();
}

/** Deletes the sandboxes there are; false if kubectl has to. */
export async function removeSandboxes(ns: string, names: string[]) {
	if (!CLUSTER) return false;
	await Promise.all(
		names.map(async (name) => {
			const r = await fetch(url(ns, 'sandbox', name), { method: 'DELETE' });
			if (!r.ok && r.status !== 404) throw new Error(`sandbox/${name}: ${await r.text()}`);
		})
	);
	return true;
}

/** What a shell command in a pod prints; undefined if kubectl has to run it, or to say why the pod takes none. */
export function exec(ns: string, pod: string, command: string) {
	if (!CLUSTER) return;
	const query = new URLSearchParams([['stdout', 'true'], ['stderr', 'true'], ...['sh', '-c', command].map((c) => ['command', c])]);
	const ws = new WebSocket(`${url(ns, 'pod', pod).replace('http', 'ws')}/exec?${query}`, 'v5.channel.k8s.io');
	ws.binaryType = 'arraybuffer';
	const streams: Buffer[][] = [[], [], [], []]; // by number: input, output, errors, how it ended
	ws.onmessage = ({ data }) => {
		const message = Buffer.from(data as ArrayBuffer);
		streams[message[0]].push(message.subarray(1));
	};
	return new Promise<string | undefined>((resolve, reject) => {
		ws.onclose = () => {
			const [, out, errors, end] = streams.map((s) => Buffer.concat(s).toString());
			if (!end) return resolve(undefined);
			const status = JSON.parse(end) as { status: string; message?: string };
			if (status.status === 'Success') resolve(out);
			else reject(new Error(`${command} in ${pod}: ${errors}${status.message}`));
		};
	});
}
