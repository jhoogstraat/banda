import { router } from 'expo-router';
import { NativeTabs } from 'expo-router/native-tabs';
import { inbox } from '@/state/inbox';
import { useStore } from '@/state/store';
import { color } from '@/ui';

export const unstable_settings = { anchor: 'threads' };

export default function Tabs() {
	const pending = useStore(inbox, (s) => s.decisions.length);
	return (
		<NativeTabs tintColor={color.fg} minimizeBehavior="onScrollDown" badgeBackgroundColor={color.badge}>
			<NativeTabs.Trigger name="threads">
				<NativeTabs.Trigger.Icon sf={{ default: 'bubble.left.and.text.bubble.right', selected: 'bubble.left.and.text.bubble.right.fill' }} />
				<NativeTabs.Trigger.Label>Threads</NativeTabs.Trigger.Label>
			</NativeTabs.Trigger>
			<NativeTabs.Trigger name="decisions">
				<NativeTabs.Trigger.Icon sf={{ default: 'hand.raised', selected: 'hand.raised.fill' }} />
				<NativeTabs.Trigger.Label>Decisions</NativeTabs.Trigger.Label>
				{pending > 0 && <NativeTabs.Trigger.Badge>{String(pending)}</NativeTabs.Trigger.Badge>}
			</NativeTabs.Trigger>
			<NativeTabs.Trigger name="team">
				<NativeTabs.Trigger.Icon sf={{ default: 'person.2', selected: 'person.2.fill' }} />
				<NativeTabs.Trigger.Label>Team</NativeTabs.Trigger.Label>
			</NativeTabs.Trigger>
			<NativeTabs.Trigger name="settings">
				<NativeTabs.Trigger.Icon sf={{ default: 'gearshape', selected: 'gearshape.fill' }} />
				<NativeTabs.Trigger.Label>Settings</NativeTabs.Trigger.Label>
			</NativeTabs.Trigger>
			{/* Not a page: it opens the composer over whatever tab is shown. */}
			<NativeTabs.Trigger name="compose" role="search" prominent disabled listeners={{ tabPress: () => router.push('/new') }}>
				<NativeTabs.Trigger.Icon sf="square.and.pencil" />
				<NativeTabs.Trigger.Label>New thread</NativeTabs.Trigger.Label>
			</NativeTabs.Trigger>
		</NativeTabs>
	);
}
