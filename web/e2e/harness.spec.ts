// The harness's own capabilities that no scenario would name when they break.
import { writeFile } from 'node:fs/promises';
import { kube, test } from './fixtures.ts';

test('a test’s API stays on the kind cluster when kubeconfig’s current context moves', async ({ startApi }, testInfo) => {
	// As `kind create cluster` does for a second cluster: an API that followed it would find no namespace.
	const config = await kube('config', 'view', '--raw');
	const kubeconfig = testInfo.outputPath('kubeconfig');
	await writeFile(kubeconfig, config.replace(/^current-context: .*$/m, 'current-context: elsewhere'));
	await startApi({ KUBECONFIG: kubeconfig });
});
