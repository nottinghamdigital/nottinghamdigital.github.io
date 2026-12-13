/**
 * Builds /calendar.ics — an RFC 5545 iCalendar feed of every known upcoming
 * event, for subscribing in a calendar app. Pure (no Astro imports) so the
 * fiddly parts of the format are unit tested: CRLF line endings, 75-octet
 * line folding, TEXT escaping and stable UIDs.
 *
 * Event titles are scraped from third-party pages and meetup text comes
 * from PRs, so every TEXT value is escaped and folded here: a newline or
 * `;`/`,` in a title can't start a property or component of its own.
 */
import { createHash } from 'node:crypto';
import type { NextEvent } from '../events';

/** Used when the source published no end time: an evening meetup's usual length. */
export const DEFAULT_DURATION = 'PT2H';

/** How often to ask clients to re-fetch. The site rebuilds daily. */
const REFRESH = 'PT12H';

export interface CalendarEvent {
	event: NextEvent;
	groupName: string;
	groupUrl: string;
	groupSummary: string;
	categoryLabel: string;
}

/** RFC 5545 §3.3.11 TEXT escaping: backslash, semicolon, comma, newline. */
export function escapeText(value: string): string {
	return value
		.replace(/\\/g, '\\\\')
		.replace(/;/g, '\\;')
		.replace(/,/g, '\\,')
		.replace(/\r\n|\r|\n/g, '\\n')
		// Not line breaks in RFC 5545, but a lenient parser might split on
		// them; meetup text from YAML never passes through the loader's
		// control-character cleanup.
		.replace(/[\u0085\u2028\u2029]/g, ' ');
}

/**
 * RFC 5545 §3.1: lines longer than 75 octets are folded with CRLF + a single
 * space. Counted in UTF-8 bytes, and never splitting a multi-byte character,
 * so titles with emoji or accents stay valid.
 */
export function foldLine(line: string): string {
	const encoder = new TextEncoder();
	const out: string[] = [];
	let current = '';
	let bytes = 0;
	for (const char of line) {
		const size = encoder.encode(char).length;
		// The first line holds 75 octets; continuation lines lose one to the leading space.
		const limit = out.length === 0 ? 75 : 74;
		if (bytes + size > limit) {
			out.push(current);
			current = '';
			bytes = 0;
		}
		current += char;
		bytes += size;
	}
	out.push(current);
	return out.join('\r\n ');
}

/** 2027-01-08T08:00:00.000Z → 20270108T080000Z */
export function formatUtc(iso: string): string {
	return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/**
 * Stable across rebuilds, so a subscribed calendar updates an event rather
 * than duplicating it. The URL alone isn't unique: an Eventbrite series
 * reuses one URL for every occurrence, so the start time is part of it.
 */
export function eventUid(event: NextEvent): string {
	const hash = createHash('sha1').update(`${event.url}\n${event.date}`).digest('hex');
	return `${hash}@nottingham.digital`;
}

/** "Codebar: Workshop", unless the title already starts with the group's name. */
export function eventSummary(title: string, groupName: string): string {
	return title.toLowerCase().startsWith(groupName.toLowerCase())
		? title
		: `${groupName}: ${title}`;
}

function locationText(event: NextEvent): string | undefined {
	const loc = event.location;
	if (!loc) return undefined;
	const place = [loc.name, loc.address].filter(Boolean).join(', ');
	if (place) return place;
	return loc.online ? 'Online' : undefined;
}

export function buildCalendar(options: {
	events: readonly CalendarEvent[];
	now: Date;
	name: string;
	description: string;
}): string {
	const { events, now, name, description } = options;
	const stamp = formatUtc(now.toISOString());
	const lines: string[] = [
		'BEGIN:VCALENDAR',
		'VERSION:2.0',
		'PRODID:-//Nottingham Digital//Events//EN',
		'CALSCALE:GREGORIAN',
		// No METHOD: this is a plain subscription file, not an iTIP scheduling
		// message. METHOD:PUBLISH would require an ORGANIZER on every VEVENT
		// (RFC 5546 3.2.1), and the feed has no organiser address to give.
		`X-WR-CALNAME:${escapeText(name)}`,
		`X-WR-CALDESC:${escapeText(description)}`,
		'X-WR-TIMEZONE:Europe/London',
		`REFRESH-INTERVAL;VALUE=DURATION:${REFRESH}`,
		`X-PUBLISHED-TTL:${REFRESH}`,
	];

	for (const { event, groupName, groupUrl, groupSummary, categoryLabel } of events) {
		const details = [
			event.url,
			'',
			`Run by ${groupName} (${groupUrl}).`,
			groupSummary.replace(/\s+/g, ' ').trim(),
		];
		if (!event.end) {
			details.push('', 'End time not published: shown as two hours.');
		}
		const location = locationText(event);

		lines.push(
			'BEGIN:VEVENT',
			`UID:${eventUid(event)}`,
			`DTSTAMP:${stamp}`,
			`DTSTART:${formatUtc(event.date)}`,
			event.end ? `DTEND:${formatUtc(event.end)}` : `DURATION:${DEFAULT_DURATION}`,
			`SUMMARY:${escapeText(eventSummary(event.title, groupName))}`,
			`DESCRIPTION:${escapeText(details.join('\n'))}`,
			// URI value, not TEXT: no escaping, and the loader only lets
			// absolute http(s) URLs through.
			`URL:${event.url}`,
			...(location ? [`LOCATION:${escapeText(location)}`] : []),
			`CATEGORIES:${escapeText(categoryLabel)}`,
			'STATUS:CONFIRMED',
			'TRANSP:OPAQUE',
			'END:VEVENT',
		);
	}

	lines.push('END:VCALENDAR');
	return lines.map(foldLine).join('\r\n') + '\r\n';
}
