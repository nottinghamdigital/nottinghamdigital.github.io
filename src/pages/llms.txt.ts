/**
 * /llms.txt — the directory as plain Markdown for LLM agents (llmstxt.org).
 * Emitted as dist/llms.txt; GitHub Pages serves it as text/plain from the
 * extension, so the header below only matters in dev.
 */
import type { APIRoute } from 'astro';
import { categoryById, type CategoryId } from '../data/categories';
import { loadMeetups, loadUpcomingEvents } from '../data/events';
import { buildLlmsTxt } from '../lib/feeds/llms-txt';

export const GET: APIRoute = async ({ site }) => {
	const [meetups, upcoming] = await Promise.all([
		loadMeetups(),
		loadUpcomingEvents(),
	]);
	const body = buildLlmsTxt({
		meetups,
		upcoming,
		categoryLabel: (id) => categoryById(id as CategoryId).label,
		site: site ?? new URL('https://nottingham.digital'),
		repoUrl: 'https://github.com/nottinghamdigital/nottinghamdigital.github.io',
	});
	return new Response(body, {
		headers: { 'Content-Type': 'text/plain; charset=utf-8' },
	});
};
