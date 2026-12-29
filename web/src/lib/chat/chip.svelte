<script lang="ts">
	import { Button, type ButtonProps } from '#lib/components/ui/button/index.js';

	// A choice in a message box's toolbar.
	let { class: className = '', ...rest }: ButtonProps = $props();
</script>

<Button variant="ghost" class="shrink-0 px-3 text-muted-foreground {className}" {...rest} />
