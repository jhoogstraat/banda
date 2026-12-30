import { Switch as Native } from '@expo/ui/jetpack-compose';
import { semantics } from '@expo/ui/jetpack-compose/modifiers';
import { haptic } from './haptics';
import { Host } from './native';

/** On or off, in a React Native page (forms have SwitchRow). */
export const Switch = ({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) => (
	<Host matchContents>
		<Native value={on} onCheckedChange={(v) => (haptic.pick(), onChange(v))} modifiers={[semantics({ contentDescription: label })]} />
	</Host>
);
