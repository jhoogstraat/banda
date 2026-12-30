import type { ReactNode } from 'react';
import { Button, Host, Menu as Native, Picker, RNHostView, Section, Text, Toggle } from '@expo/ui/swift-ui';
import { accessibilityLabel, disabled, labelsHidden, pickerStyle, tag } from '@expo/ui/swift-ui/modifiers';
import { choices } from '@web/options.ts';
import { Chip } from './chip';
import { haptic } from './haptics';
import type { SFSymbol } from './icon';

type Option = readonly [value: string, label: string];
export type Choice = { label: string; value: string; options: readonly (string | Option)[]; onPick: (value: string) => void };
/** An entry of a menu. `on`: it is switched on or off, and has a tick while it is on. */
export type MenuItem = { id?: string; title: string; icon?: SFSymbol; destructive?: boolean; disabled?: boolean; on?: boolean; run: () => void };

export const Items = ({ items }: { items: MenuItem[] }) =>
	items.map((a) =>
		a.on === undefined ? (
			<Button key={a.id ?? a.title} label={a.title} systemImage={a.icon} role={a.destructive ? 'destructive' : undefined} modifiers={a.disabled ? [disabled()] : undefined} onPress={a.run} />
		) : (
			<Toggle key={a.id ?? a.title} label={a.title} isOn={a.on} onIsOnChange={a.run} />
		)
	);

/** The system's menu, opened by a tap on what it is around. That says what it is (`label` and `hint` are for Android). */
export const Menu = ({ groups, children }: { groups: MenuItem[][]; label: string; hint?: string; children: ReactNode }) => (
	<Host matchContents>
		<Native label={<RNHostView matchContents>{children as React.JSX.Element}</RNHostView>}>
			{groups.map((group, i) => (
				<Section key={i}>
					<Items items={group} />
				</Section>
			))}
		</Native>
	</Host>
);

/** One of a few: in the system's menu, or all in view. */
export function Choices({ label, value, options, onPick, look }: Choice & { look: 'menu' | 'inline' }) {
	return (
		<Picker label={label} selection={value} onSelectionChange={(v: string) => v !== value && (haptic.pick(), onPick(v))} modifiers={look === 'inline' ? [pickerStyle('inline'), labelsHidden()] : [pickerStyle('menu')]}>
			{choices(options, value).map(([v, text]) => (
				<Text key={v} modifiers={[tag(v)]}>
					{text}
				</Text>
			))}
		</Picker>
	);
}

/** A chip with its choices in the system's menu, under the name of what they set; the name alone while nothing is picked, or to add one of them. `on`: it narrows something, so it is filled. */
export function ChoiceMenu({ icon, on, short = (text) => text, ...choice }: Choice & { icon?: SFSymbol; on?: boolean; short?: (text: string) => string }) {
	const { label, value, options } = choice;
	const now = choices(options, value).find(([v]) => v === value)?.[1];
	return (
		<Host matchContents>
			<Native
				label={
					<RNHostView matchContents>
						<Chip icon={icon} label={now === undefined ? label : short(now)} selected={on} trailing="chevron.up.chevron.down" />
					</RNHostView>
				}
				modifiers={[accessibilityLabel(now === undefined ? label : `${label}: ${now}`)]}
			>
				<Text>{label}</Text>
				<Choices {...choice} look="inline" />
			</Native>
		</Host>
	);
}
