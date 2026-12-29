import { router, Stack } from 'expo-router';
import { Button } from './button';
import { Alone, Empty } from './empty';

/** Where a link leads that no page here answers. */
export const NotFound = () => (
	<Alone>
		<Stack.Screen options={{ title: '' }} />
		<Empty icon="questionmark.folder" title="Page not found" text="The link is wrong, or made for a newer Banda app.">
			<Button
				title="Go to your threads"
				onPress={() => {
					if (router.canDismiss()) router.dismissAll();
					router.replace('/');
				}}
			/>
		</Empty>
	</Alone>
);
