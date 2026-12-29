import { useEffect, useState } from 'react';
import { ScrollView } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import type { PreviewPort, Thread } from '@web/gen/banda/v1/banda_pb.js';
import { pickPort } from '@web/preview.ts';
import { api } from '@/api/client';
import { errorText } from '@/api/error';
import { keepOpen } from '@/state/stream';
import { useThread, type OpenThread } from '@/state/thread';
import { Empty } from '@/ui';
import { EnvironmentState } from '@/ui/environment';
import { ThreadGate } from '@/ui/thread-gate';
import { Page } from './page';

/** The app running in the thread's environment. `?port=`: the one to show, once it listens. */
export function BrowserScreen() {
	const { id, port } = useLocalSearchParams<{ id: string; port?: string }>();
	const open = useThread(id);
	return <ThreadGate open={open}>{(thread) => <Ports key={port} open={open} thread={thread} want={Number(port)} />}</ThreadGate>;
}

type State = { running?: boolean; ports: PreviewPort[]; error: string; port?: number; want?: number };

function Ports({ open, thread, want }: { open: OpenThread; thread: Thread; want: number }) {
	const threadId = thread.id;
	const [{ running, ports, error, port }, setState] = useState<State>({ ports: [], error: '', want });
	useEffect(() => {
		const ctrl = new AbortController();
		keepOpen(ctrl.signal, async (signal) => {
			try {
				for await (const { running, ports } of api.previewWatch({ threadId }, { signal })) {
					if (running === undefined) continue; // a keepalive
					setState(({ port, want }) => {
						// A port once shown stays, also while its server restarts.
						const wanted = ports.some((p) => p.port === want);
						return { running, ports, error: '', port: wanted ? want : (port ?? pickPort(ports)), want: wanted ? undefined : want };
					});
				}
			} catch (e) {
				if (!ctrl.signal.aborted) setState((s) => ({ ...s, error: errorText(e) }));
			}
		});
		return () => ctrl.abort();
	}, [threadId]);

	if (!running) return <EnvironmentState open={open} thread={thread} error={error} />;
	if (port) return <Page key={port} threadId={threadId} port={port} ports={ports} onPort={(port) => setState((s) => ({ ...s, port, want: undefined }))} />;
	return (
		<ScrollView contentInsetAdjustmentBehavior="automatic">
			<Empty icon="macwindow" title="Nothing is listening yet" text="When the agent starts a dev server, it shows up here." />
		</ScrollView>
	);
}
