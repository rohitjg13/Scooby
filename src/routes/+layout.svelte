<script lang="ts">
	import "../app.css";
	import { page } from "$app/state";
	let { children } = $props();
</script>

<svelte:head>
	<meta name="theme-color" content="#08080a" />
	<link rel="preconnect" href="https://fonts.googleapis.com" />
	<link
		rel="preconnect"
		href="https://fonts.gstatic.com"
		crossorigin="anonymous"
	/>
	<link
		href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap"
		rel="stylesheet"
	/>
</svelte:head>

<div class="app-container">
	{@render children()}
	<footer class="footer">
		{#if page.url.pathname.startsWith("/grade-pred")}
			<p>
				Built by <a
					href="https://github.com/pakhi-10"
					target="_blank"
					rel="noopener noreferrer">Pakhi Pragya Sinha</a
				>
				and <a
					href="https://github.com/rohitjg13"
					target="_blank"
					rel="noopener noreferrer">Rohit J G</a
				>
				under the Academic Committee · <a href="/credits">Credits</a>
			</p>
		{:else}
			<p>
				Built and Maintained by <a
					href="https://github.com/rohitjg13"
					target="_blank"
					rel="noopener noreferrer">Rohit J G</a
				>
				(Secretary of IT)
				with the Academic Committee · <a href="/credits">Credits</a>
			</p>
		{/if}
	</footer>
</div>

<style>
	.app-container {
		min-height: 100vh;
		display: flex;
		flex-direction: column;
	}

	.footer {
		margin-top: auto;
		padding: 2rem;
		text-align: center;
		color: var(--text-secondary);
		font-size: 0.875rem;
		border-top: 1px solid var(--border);
	}

	.footer a {
		color: var(--text);
		text-decoration: none;
		font-weight: 500;
		transition: opacity 0.2s;
	}

	.footer a:hover {
		opacity: 0.8;
		text-decoration: underline;
	}
</style>
