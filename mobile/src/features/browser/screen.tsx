import { useEffect, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import type { Thread } from '@web/gen/banda/v1/banda_pb.js';
import { pickPort } from '@web/preview.ts';
import { useStore } from '@/state/store';
import { useThread, type OpenThread } from '@/state/thread';
import { Empty, Page } from '@/ui';
import { EnvironmentState } from '@/ui/environment';
import { ThreadGate } from '@/ui/thread-gate';
import { Preview } from './page';

/** The app running in the thread's environment. `?port=`: the one to show, once it listens. */
export function BrowserScreen() {
	const { id, port } = useLocalSearchParams<{ id: string; port?: string }>();
	const open = useThread(id);
	return <ThreadGate open={open}>{(thread) => <Ports key={port} open={open} thread={thread} want={Number(port)} />}</ThreadGate>;
}

function Ports({ open, thread, want }: { open: OpenThread; thread: Thread; want: number }) {
	const live = useStore(open.state, (s) => s.live);
	const [{ port, asked }, show] = useState<{ port?: number; asked?: number }>({ asked: want });
	useEffect(() => {
		const ports = live?.ports ?? [];
		// A port once shown stays, also while its server restarts.
		show((s) => (ports.some((p) => p.port === s.asked) ? { port: s.asked } : s.port ? s : { ...s, port: pickPort(ports) }));
	}, [live]);

	if (!live?.running) return <EnvironmentState open={open} thread={thread} />;
	if (port) return <Preview key={port} threadId={thread.id} port={port} ports={live.ports} onPort={(port) => show({ port })} />;
	return (
		<Page>
			<Empty icon="macwindow" title="Nothing is listening yet" text="When the agent starts a dev server, it shows up here." />
		</Page>
	);
}
