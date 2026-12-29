import { useEffect } from 'react';
import { StyleSheet, useColorScheme, View } from 'react-native';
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
import { settings, sheets, type SettingsPage, type SheetPage } from '@/state/pages';
import '@/state/prefs'; // applies the appearance before the first frame
import { useStore } from '@/state/store';
import { color, Empty } from '@/ui';

export { ErrorBoundary } from '@/ui/page-error';

SplashScreen.setOptions({ fade: true, duration: 200 });

export const unstable_settings = { anchor: '(tabs)' };

// A page returns with a swipe; a sheet is for what comes back to where I was.
const sheet = { presentation: 'formSheet', sheetGrabberVisible: true, sheetAllowedDetents: [0.6, 1] as number[], headerTransparent: false, headerStyle: { backgroundColor: color.grouped as string }, contentStyle: { backgroundColor: color.grouped } } as const;

export default function Root() {
	const { signedIn, outdated } = useStore(session, (s) => ({ signedIn: s.current?.id, outdated: s.outdated }));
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
							{/* Here, not in their tab, so one opened from a thread goes back to it. */}
							<Stack.Screen name="settings/[page]" options={({ route }) => ({ title: settings[(route.params as { page: SettingsPage }).page]?.title, headerTransparent: true })} />
							<Stack.Screen name="+not-found" options={{ title: '' }} />
							<Stack.Screen name="t/[id]/index" options={{ title: '' }} />
							<Stack.Screen name="t/[id]/diff" options={{ title: 'Changes' }} />
							<Stack.Screen name="t/[id]/files" options={{ title: 'Files' }} />
							<Stack.Screen name="t/[id]/file" options={{ title: '' }} />
							<Stack.Screen name="t/[id]/terminal" options={{ title: 'Terminal' }} />
							<Stack.Screen name="t/[id]/browser" options={{ title: 'Preview' }} />
							<Stack.Screen name="t/[id]/pull" options={{ title: 'Pull request' }} />
							<Stack.Screen name="t/[id]/[sheet]" options={({ route }) => ({ ...sheet, title: sheets[(route.params as { sheet: SheetPage }).sheet] })} />
						</Stack.Protected>
					</Stack>
					{/* Over the pages, not instead of them: they are as they were once the server answers again. */}
					{signedIn && outdated && (
						<View style={styles.outdated} accessibilityViewIsModal>
							<Empty icon="arrow.down.circle" title="Update the Banda app" text="Your team’s Banda is newer than this app. Close the app in the app switcher and open it again to load the update. You stay signed in, and the text you were writing is kept." />
						</View>
					)}
				</ThemeProvider>
			</KeyboardProvider>
		</GestureHandlerRootView>
	);
}

const styles = StyleSheet.create({ outdated: { ...StyleSheet.absoluteFill, justifyContent: 'center', backgroundColor: color.bg } });

function Notifications() {
	useNotifications();
	return null;
}
