import { Redirect } from 'expo-router';
import { session } from '@/api/session';
import { SignInScreen } from '@/features/account';
import { useStore } from '@/state/store';

// Where the app opens: the sign-in, or the threads. A sign-out takes every other page away, which leaves this one.
export default function Index() {
	return useStore(session, (s) => !!s.current) ? <Redirect href="/threads" /> : <SignInScreen />;
}
