/**
 * Pure helpers for the build-time event data, kept free of `astro:*` imports
 * so vitest can exercise them directly. `src/data/events.ts` is the Astro
 * side: it reads the files and hands them to these.
 *
 * Everything in `next-events.generated.json` was scraped from third-party
 * pages (meetup.com, Luma, Eventbrite) by scripts/fetch-next-events.mjs, so
 * it is untrusted input. `sanitizeNextEvents` is the one place it is checked;
 * every page and feed reads it through here, never straight off disk.
 */

export interface EventLocation {
	/** Venue name, e.g. "Antenna". */
	name?: string;
	/** Free-text postal address as the source published it. */
	address?: string;
	/** True when the source marks the event as online. */
	online?: boolean;
}

export interface NextEvent {
	title: string;
	url: string;
	/** Start, as an ISO 8601 UTC string. */
	date: string;
	/** End, as an ISO 8601 UTC string — only when the source published one. */
	end?: string;
	location?: EventLocation;
}

/** Keyed by meetup slug (the YAML filename stem). */
export type NextEventsMap = Record<string, NextEvent[]>;

/** Longest text kept from a feed field; anything longer is truncated. */
const MAX_TEXT = 300;

function cleanText(value: unknown): string | undefined {
	if (typeof value !== 'string') return undefined;
	// Collapse whitespace (incl. newlines) and strip control characters, so a
	// value is always safe to put on one line of a text format.
	const text = value
		.replace(/[\u0000-\u001f\u007f]+/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	if (!text) return undefined;
	return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text;
}

/** Only absolute http(s) URLs — never `javascript:`, `data:` or relative. */
export function cleanUrl(value: unknown): string | undefined {
	if (typeof value !== 'string') return undefined;
	try {
		const url = new URL(value);
		return url.protocol === 'https:' || url.protocol === 'http:'
			? url.href
			: undefined;
	} catch {
		return undefined;
	}
}

function cleanDate(value: unknown): string | undefined {
	if (typeof value !== 'string') return undefined;
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function cleanLocation(value: unknown): EventLocation | undefined {
	if (!value || typeof value !== 'object') return undefined;
	const raw = value as Record<string, unknown>;
	const location: EventLocation = {};
	const name = cleanText(raw.name);
	const address = cleanText(raw.address);
	if (name) location.name = name;
	if (address) location.address = address;
	if (raw.online === true) location.online = true;
	return Object.keys(location).length > 0 ? location : undefined;
}

function cleanEvent(value: unknown): NextEvent | undefined {
	if (!value || typeof value !== 'object') return undefined;
	const raw = value as Record<string, unknown>;
	const title = cleanText(raw.title);
	const url = cleanUrl(raw.url);
	const date = cleanDate(raw.date);
	if (!title || !url || !date) return undefined;

	const event: NextEvent = { title, url, date };
	const end = cleanDate(raw.end);
	if (end && new Date(end) > new Date(date)) event.end = end;
	const location = cleanLocation(raw.location);
	if (location) event.location = location;
	return event;
}

/**
 * Validates the generated file's parsed JSON, dropping anything malformed
 * rather than failing the build: the fetcher is non-fatal by design, and a
 * bad entry from one feed shouldn't take the site down.
 */
export function sanitizeNextEvents(raw: unknown): NextEventsMap {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
	const result: NextEventsMap = {};
	for (const [slug, list] of Object.entries(raw)) {
		if (!Array.isArray(list)) continue;
		const events = list
			.map(cleanEvent)
			.filter((e): e is NextEvent => e !== undefined)
			.sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
		if (events.length > 0) result[slug] = events;
	}
	return result;
}

/**
 * Drops events that started at or before `now`. The fetcher already skips
 * past events, but the generated file can be older than the build (a local
 * rebuild from yesterday's JSON), and the outputs must not list them.
 */
export function withoutPast(nextEvents: NextEventsMap, now: Date): NextEventsMap {
	const result: NextEventsMap = {};
	for (const [slug, events] of Object.entries(nextEvents)) {
		const upcoming = events.filter((e) => Date.parse(e.date) > now.getTime());
		if (upcoming.length > 0) result[slug] = upcoming;
	}
	return result;
}

/**
 * Every event joined to the meetup that runs it, soonest first. Meetups
 * with no entry contribute nothing; a meetup can contribute several (an
 * Eventbrite organiser running more than one series).
 */
export function joinEvents<M extends { id: string }>(
	meetups: readonly M[],
	nextEvents: NextEventsMap,
): { meetup: M; event: NextEvent }[] {
	return meetups
		.flatMap((meetup) =>
			(nextEvents[meetup.id] ?? []).map((event) => ({ meetup, event })),
		)
		.sort((a, b) => Date.parse(a.event.date) - Date.parse(b.event.date));
}
