import { NativeTabs } from 'expo-router/native-tabs';
import { inbox } from '@/state/inbox';
import { useStore } from '@/state/store';
import { color } from '@/ui';
import { tabIcon } from '@/ui/icon';

export const unstable_settings = { anchor: 'threads' };

/** Material's navigation bar. A new thread is a button over the lists instead (TabStack). */
export default function Tabs() {
	'use no memo'; // colors
	const pending = useStore(inbox, (s) => s.decisions.length);
	return (
		<NativeTabs
			backgroundColor={color.card} indicatorColor={color.pressed} rippleColor={color.pressed} badgeBackgroundColor={color.attention} badgeTextColor={color.onAttention} labelVisibilityMode="labeled"
			iconColor={{ default: color.mutedFg, selected: color.fg }} labelStyle={{ default: { color: color.mutedFg }, selected: { color: color.fg } }}
		>
			<NativeTabs.Trigger name="threads">
				<NativeTabs.Trigger.Icon src={{ default: tabIcon('bubble.left.and.text.bubble.right'), selected: tabIcon('bubble.left.and.text.bubble.right.fill') }} />
				<NativeTabs.Trigger.Label>Threads</NativeTabs.Trigger.Label>
			</NativeTabs.Trigger>
			<NativeTabs.Trigger name="decisions">
				<NativeTabs.Trigger.Icon src={{ default: tabIcon('hand.raised'), selected: tabIcon('hand.raised.fill') }} />
				<NativeTabs.Trigger.Label>Decisions</NativeTabs.Trigger.Label>
				{pending > 0 && <NativeTabs.Trigger.Badge>{String(pending)}</NativeTabs.Trigger.Badge>}
			</NativeTabs.Trigger>
			<NativeTabs.Trigger name="team">
				<NativeTabs.Trigger.Icon src={{ default: tabIcon('person.2'), selected: tabIcon('person.2.fill') }} />
				<NativeTabs.Trigger.Label>Team</NativeTabs.Trigger.Label>
			</NativeTabs.Trigger>
			<NativeTabs.Trigger name="settings">
				<NativeTabs.Trigger.Icon src={{ default: tabIcon('gearshape'), selected: tabIcon('gearshape.fill') }} />
				<NativeTabs.Trigger.Label>Settings</NativeTabs.Trigger.Label>
			</NativeTabs.Trigger>
			<NativeTabs.Trigger name="compose" hidden />
		</NativeTabs>
	);
}
