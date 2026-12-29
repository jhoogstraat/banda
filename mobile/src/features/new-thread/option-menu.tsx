import { Host, HStack, Image, Menu, Picker, Text } from '@expo/ui/swift-ui';
import { accessibilityLabel, background, font, foregroundStyle, lineLimit, padding, pickerStyle, shapes, tag } from '@expo/ui/swift-ui/modifiers';
import { color, haptic, type SFSymbol } from '@/ui';

type Props = { label: string; icon: SFSymbol; value: string; options: string[]; onChange: (value: string) => void; short?: (value: string) => string };

/** A chip that picks one of a few values from a native menu; it looks like ui/Chip. */
export const OptionMenu = ({ label, icon, value, options, onChange, short = (v) => v }: Props) => (
	<Host matchContents>
		<Menu
			label={
				<HStack spacing={5} modifiers={[padding({ horizontal: 12, vertical: 7 }), background(color.muted, shapes.capsule()), foregroundStyle(color.fg)]}>
					<Image systemName={icon} modifiers={[font({ textStyle: 'footnote' })]} />
					<Text modifiers={[font({ textStyle: 'subheadline', weight: 'medium' }), lineLimit(1)]}>{short(value)}</Text>
					<Image systemName="chevron.down" modifiers={[font({ textStyle: 'caption2', weight: 'medium' })]} />
				</HStack>
			}
			modifiers={[accessibilityLabel(`${label}: ${value}`)]}
		>
			{/* The menu's heading: a picker shows no label here. */}
			<Text>{label}</Text>
			<Picker
				label={label}
				selection={value}
				onSelectionChange={(v) => {
					if (v === value) return;
					haptic.pick();
					onChange(v);
				}}
				modifiers={[pickerStyle('inline')]}
			>
				{(options.includes(value) ? options : [value, ...options]).map((o) => (
					<Text key={o} modifiers={[tag(o)]}>
						{o}
					</Text>
				))}
			</Picker>
		</Menu>
	</Host>
);
