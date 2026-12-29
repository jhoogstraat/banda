import { Host, Menu, Picker, RNHostView, Text } from '@expo/ui/swift-ui';
import { accessibilityLabel, labelsHidden, pickerStyle, tag } from '@expo/ui/swift-ui/modifiers';
import { Chip } from './chip';
import { haptic } from './haptics';
import type { SFSymbol } from './icon';

type Option = readonly [value: string, label: string];
export type Choice = { label: string; value: string; options: readonly (string | Option)[]; onPick: (value: string) => void };

/** One of a few: in the system's menu, or all in view. A value that is no longer offered, as an old model, stays the one picked. */
export function Choices({ label, value, options, onPick, look }: Choice & { look: 'menu' | 'inline' }) {
	return (
		<Picker label={label} selection={value} onSelectionChange={(v: string) => v !== value && (haptic.pick(), onPick(v))} modifiers={look === 'inline' ? [pickerStyle('inline'), labelsHidden()] : [pickerStyle('menu')]}>
			{pairs(options, value).map(([v, text]) => (
				<Text key={v} modifiers={[tag(v)]}>
					{text}
				</Text>
			))}
		</Picker>
	);
}

function pairs(options: Choice['options'], value: string): Option[] {
	const all = options.map((o): Option => (typeof o === 'string' ? [o, o] : o));
	return !value || all.some(([v]) => v === value) ? all : [[value, value], ...all];
}

/** A chip with its choices in the system's menu, under the name of what they set; the name alone while nothing is picked, or to add one of them. `on`: it narrows something, so it is filled. */
export function ChoiceMenu({ icon, on, short = (text) => text, ...choice }: Choice & { icon?: SFSymbol; on?: boolean; short?: (text: string) => string }) {
	const { label, value, options } = choice;
	const now = pairs(options, value).find(([v]) => v === value)?.[1];
	return (
		<Host matchContents>
			<Menu
				label={
					<RNHostView matchContents>
						<Chip icon={icon} label={now === undefined ? label : short(now)} selected={on} trailing="chevron.up.chevron.down" />
					</RNHostView>
				}
				modifiers={[accessibilityLabel(now === undefined ? label : `${label}: ${now}`)]}
			>
				<Text>{label}</Text>
				<Choices {...choice} look="inline" />
			</Menu>
		</Host>
	);
}
