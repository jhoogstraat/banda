<script lang="ts">
	import { initials } from '#lib/utils.js';

	let { name, class: className = 'size-6' }: { name: string; class?: string } = $props();
	// A person keeps their color everywhere, so faces are told apart before names are read.
	const hue = $derived([...name].reduce((h, c) => (h * 31 + c.codePointAt(0)!) % 360, 0));
</script>

<span
	class="inline-flex shrink-0 items-center justify-center rounded-full text-[10px] font-medium text-foreground select-none {className}"
	style="background-color: oklch(0.6 0.12 {hue} / 0.3)"
	title={name}>{initials(name)}</span
>
