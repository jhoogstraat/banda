import { forgeAction } from '@web/forge.ts';
import { openHref } from '@/state/links';
import { Button } from '@/ui';

/** What a forge's error asks of the person, and opens where they do it: Settings, or the forge's own page. */
export function forgeFix(message: string) {
	const action = forgeAction(message);
	if (!action) return;
	return { ...action, open: () => void openHref(action.href) };
}

/** That as a button; nothing when the message names no action. */
export function ForgeAction({ message }: { message: string }) {
	const fix = forgeFix(message);
	return fix ? <Button small title={fix.label} icon={fix.external ? 'arrow.up.right' : undefined} onPress={fix.open} style={{ alignSelf: 'flex-start' }} /> : null;
}
