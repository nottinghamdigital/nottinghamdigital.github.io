/**
 * /calendar.ics — every known upcoming event as a subscribable iCalendar
 * feed. Emitted as dist/calendar.ics; GitHub Pages serves it as
 * text/calendar from the extension, so the header below only matters in dev.
 * Format details: src/lib/feeds/ical.ts.
 */
import type { APIRoute } from 'astro';
import { categoryById } from '../data/categories';
import { loadUpcomingEvents } from '../data/events';
import { buildCalendar } from '../lib/feeds/ical';

export const GET: APIRoute = async () => {
	const now = new Date();
	const upcoming = await loadUpcomingEvents(now);
	const body = buildCalendar({
		now,
		name: 'Nottingham Digital',
		description:
			'Upcoming tech, design and ops meetups in Nottingham, from nottingham.digital.',
		events: upcoming.map(({ meetup, event }) => ({
			event,
			groupName: meetup.data.name,
			groupUrl: meetup.data.url,
			groupSummary: meetup.data.summary,
			categoryLabel: categoryById(meetup.data.category).label,
		})),
	});
	return new Response(body, {
		headers: { 'Content-Type': 'text/calendar; charset=utf-8' },
	});
};
