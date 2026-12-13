/**
 * Builds /events.json: the whole directory (every group) plus every known
 * upcoming event, for anyone building on the data. Pure so it can be unit
 * tested; src/pages/events.json.ts feeds it from src/data/events.ts.
 *
 * The shape is a public contract — other sites and bots read it, and GitHub
 * Pages serves it with `Access-Control-Allow-Origin: *`. Additive changes
 * (a new optional key) are fine; renaming or removing a key, or changing a
 * type, means bumping `version` and saying so in the README.
 */
import type { NextEvent } from '../events';

export const EVENTS_JSON_VERSION = 1;

/** The subset of a meetups collection entry this feed reads. */
export interface MeetupEntry {
	id: string;
	data: {
		name: string;
		url: string;
		events?: string;
		summary: string;
		notes?: string;
		cadence: string;
		category: string;
		links: { label: string; url: string }[];
	};
}

export interface EventsJson {
	version: number;
	generated: string;
	home_page_url: string;
	groups: {
		id: string;
		name: string;
		url: string;
		events_url?: string;
		summary: string;
		notes?: string;
		cadence: string;
		category: string;
		links: { label: string; url: string }[];
	}[];
	events: {
		title: string;
		url: string;
		start: string;
		end?: string;
		location?: NextEvent['location'];
		/** The `id` of the group in `groups` that runs it. */
		group: string;
	}[];
}

export function buildEventsJson(options: {
	meetups: readonly MeetupEntry[];
	upcoming: readonly { meetup: { id: string }; event: NextEvent }[];
	generated: Date;
	site: URL;
}): EventsJson {
	const { meetups, upcoming, generated, site } = options;
	return {
		version: EVENTS_JSON_VERSION,
		generated: generated.toISOString(),
		home_page_url: new URL('/', site).href,
		groups: meetups.map(({ id, data }) => ({
			id,
			name: data.name,
			url: data.url,
			...(data.events && { events_url: data.events }),
			summary: data.summary.trim(),
			...(data.notes && { notes: data.notes.trim() }),
			cadence: data.cadence,
			category: data.category,
			links: data.links.map(({ label, url }) => ({ label, url })),
		})),
		events: upcoming.map(({ meetup, event }) => ({
			title: event.title,
			url: event.url,
			start: event.date,
			...(event.end && { end: event.end }),
			...(event.location && { location: event.location }),
			group: meetup.id,
		})),
	};
}
