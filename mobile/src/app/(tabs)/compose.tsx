import { Redirect } from 'expo-router';

/** Behind the new-thread button in the tab bar, which never selects it. */
export default () => <Redirect href="/new" />;
