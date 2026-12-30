import * as Haptics from 'expo-haptics';

const feel = (type: Haptics.AndroidHaptics) => () => void Haptics.performAndroidHapticsAsync(type).catch(() => {});

/** What a touch did, felt: Android's own feedback, which follows the system's setting for it. */
export const haptic = {
	/** A choice changed. */
	pick: feel(Haptics.AndroidHaptics.Segment_Tick),
	/** Something moved: a swipe took hold, a menu opened. */
	tap: feel(Haptics.AndroidHaptics.Context_Click),
	/** Sent, allowed, merged. */
	done: feel(Haptics.AndroidHaptics.Confirm),
	/** It failed. */
	failed: feel(Haptics.AndroidHaptics.Reject)
};
