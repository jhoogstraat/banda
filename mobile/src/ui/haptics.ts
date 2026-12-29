import * as Haptics from 'expo-haptics';

/** What a touch did, felt. */
export const haptic = {
	/** A choice changed. */
	pick: () => void Haptics.selectionAsync().catch(() => {}),
	/** Something moved: a swipe took hold, a menu opened. */
	tap: () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}),
	/** Sent, allowed, merged. */
	done: () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {}),
	/** It failed. */
	failed: () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {})
};
