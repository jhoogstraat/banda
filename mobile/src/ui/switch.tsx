import { Host, Toggle } from '@expo/ui/swift-ui';
import { accessibilityLabel, labelsHidden, tint } from '@expo/ui/swift-ui/modifiers';
import { color } from './theme';

/** On or off, in a React Native page (forms have SwitchRow). */
export const Switch = ({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) => (
	<Host matchContents>
		<Toggle isOn={on} onIsOnChange={onChange} label={label} modifiers={[labelsHidden(), tint(color.success), accessibilityLabel(label)]} />
	</Host>
);
