import type { ReactElement } from 'react';
import { Host, Menu as SwiftMenu, Picker, RNHostView, Text } from '@expo/ui/swift-ui';
import { accessibilityLabel as named, tag } from '@expo/ui/swift-ui/modifiers';
import { haptic } from './haptics';

type Props = { value: string; options: [value: string, label: string][]; onPick: (value: string) => void; /** What opens it: a Chip, say. */ children: ReactElement; accessibilityLabel?: string };

/** A native menu of choices, the current one checked. */
export const ChoiceMenu = ({ value, options, onPick, children, accessibilityLabel }: Props) => (
	<Host matchContents>
		<SwiftMenu label={<RNHostView matchContents>{children}</RNHostView>} modifiers={accessibilityLabel ? [named(accessibilityLabel)] : undefined}>
			<Picker selection={value} onSelectionChange={(v: string) => (haptic.pick(), onPick(v))}>
				{options.map(([v, label]) => (
					<Text key={v} modifiers={[tag(v)]}>
						{label}
					</Text>
				))}
			</Picker>
		</SwiftMenu>
	</Host>
);

