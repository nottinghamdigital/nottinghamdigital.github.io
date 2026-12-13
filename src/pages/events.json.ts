/**
 * /events.json — every group and every known upcoming event, as JSON.
 * Emitted as dist/events.json at build time; GitHub Pages picks the
 * Content-Type from the extension, so the header below only matters in dev.
 * Shape and stability rules: src/lib/feeds/events-json.ts.
 */
import type { APIRoute } from 'astro';
import { loadMeetups, loadUpcomingEvents } from '../data/events';
import { buildEventsJson } from '../lib/feeds/events-json';

export const GET: APIRoute = async ({ site }) => {
	const generated = new Date();
	const [meetups, upcoming] = await Promise.all([
		loadMeetups(),
		loadUpcomingEvents(generated),
	]);
	const body = buildEventsJson({
		meetups,
		upcoming,
		generated,
		site: site ?? new URL('https://nottingham.digital'),
	});
	return new Response(JSON.stringify(body, null, '\t') + '\n', {
		headers: { 'Content-Type': 'application/json; charset=utf-8' },
	});
};
