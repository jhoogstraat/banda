import { ActivityIndicator, Platform, type ActivityIndicatorProps } from 'react-native';
import { color } from './theme';

/** That something is on its way. Android would draw it in the system's accent. */
export const Busy = (props: ActivityIndicatorProps) => <ActivityIndicator color={Platform.OS === 'android' ? color.mutedFg : undefined} {...props} />;
