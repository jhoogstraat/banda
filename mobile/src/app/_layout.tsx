import { useEffect } from 'react';
import { useColorScheme } from 'react-native';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, useNavigationContainerRef } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { session } from '@/api/session';
import { used, useNotifications } from '@/features/notifications';
import { clearState } from '@/state/account';
import { watchInbox } from '@/state/inbox';
import { setNavigation } from '@/state/links';
import { sheets } from '@/state/pages';
import '@/state/prefs'; // applies the appearance before the first frame
import { useStore } from '@/state/store';
import { color } from '@/ui';

export { ErrorBoundary } from '@/ui/page-error';

SplashScreen.setOptions({ fade: true, duration: 200 });

export const unstable_settings = { anchor: '(tabs)' };

// A page returns with a swipe; a sheet is for what comes back to where I was.
const sheet = { presentation: 'formSheet', sheetGrabberVisible: true, sheetAllowedDetents: [0.6, 1] as number[], headerTransparent: false, headerStyle: { backgroundColor: color.grouped as string }, contentStyle: { backgroundColor: color.grouped } } as const;

// The settings pages: here, not in their tab, so one opened from a thread goes back to it.
const settings = {
	claude: 'Claude Code', login: 'Log in', accounts: 'Accounts', git: 'Git identity', defaults: 'New threads', secrets: 'Secrets', phones: 'Phones', github: 'GitHub App',
	gitlab: 'GitLab', 'team-secrets': 'Team secrets', identity: 'Workload identity', recipes: 'Recipes', notifications: 'Notifications', appearance: 'Appearance'
};

export default function Root() {
	const signedIn = useStore(session, (s) => s.current?.id);
	const dark = useColorScheme() === 'dark';
	const navigation = useNavigationContainerRef();
	useEffect(() => setNavigation(navigation), [navigation]);
	useEffect(() => {
		if (!signedIn) return;
		const ctrl = new AbortController();
		watchInbox(ctrl.signal);
		return () => {
			ctrl.abort();
			clearState();
		};
	}, [signedIn]);

	return (
		<GestureHandlerRootView style={{ flex: 1, backgroundColor: color.bg }} onStartShouldSetResponderCapture={() => (used(), false)}>
			<KeyboardProvider>
				{/* The native bars take light or dark from the navigation theme, not from the system: without it titles stay black. */}
				<ThemeProvider value={dark ? DarkTheme : DefaultTheme}>
					<StatusBar style="auto" />
					{signedIn && <Notifications />}
					<Stack screenOptions={{ headerTintColor: color.fg as string, headerBackButtonDisplayMode: 'minimal', contentStyle: { backgroundColor: color.bg }, headerShadowVisible: false }}>
						<Stack.Screen name="index" options={{ headerShown: false, animation: 'fade' }} />
						<Stack.Screen name="signin" options={{ headerShown: false, animation: 'fade' }} />
						<Stack.Protected guard={!!signedIn}>
							<Stack.Screen name="(tabs)" options={{ headerShown: false }} />
							<Stack.Screen name="new" options={{ presentation: 'modal', title: 'New thread' }} />
							<Stack.Screen name="new/repo" options={{ presentation: 'modal', title: 'Repository' }} />
							<Stack.Screen name="search" options={{ title: 'Search' }} />
							<Stack.Screen name="compare" options={{ title: 'Compare' }} />
							<Stack.Screen name="u/[id]" options={{ title: '' }} />
							{Object.entries(settings).map(([page, title]) => <Stack.Screen key={page} name={`settings/${page}`} options={{ title, headerTransparent: true }} />)}
							<Stack.Screen name="+not-found" options={{ title: '' }} />
							<Stack.Screen name="t/[id]/index" options={{ title: '' }} />
							<Stack.Screen name="t/[id]/diff" options={{ title: 'Changes' }} />
							<Stack.Screen name="t/[id]/files" options={{ title: 'Files' }} />
							<Stack.Screen name="t/[id]/file" options={{ title: '' }} />
							<Stack.Screen name="t/[id]/terminal" options={{ title: 'Terminal' }} />
							<Stack.Screen name="t/[id]/browser" options={{ title: 'Preview' }} />
							<Stack.Screen name="t/[id]/pull" options={{ title: 'Pull request' }} />
							{Object.entries(sheets).map(([page, title]) => <Stack.Screen key={page} name={`t/[id]/${page}`} options={{ ...sheet, title }} />)}
						</Stack.Protected>
					</Stack>
				</ThemeProvider>
			</KeyboardProvider>
		</GestureHandlerRootView>
	);
}

function Notifications() {
	useNotifications();
	return null;
}
