import { describe, expect, it } from 'vitest';
import {
	buildCalendar,
	escapeText,
	eventSummary,
	eventUid,
	foldLine,
	formatUtc,
	type CalendarEvent,
} from '../../src/lib/feeds/ical';

const calEvent = (overrides: Partial<CalendarEvent['event']> = {}): CalendarEvent => ({
	event: {
		title: 'December workshop',
		url: 'https://www.meetup.com/codebar-nottingham/events/1/',
		date: '2027-01-12T18:30:00.000Z',
		...overrides,
	},
	groupName: 'Codebar',
	groupUrl: 'https://codebar.io',
	groupSummary: 'Free coding workshops.',
	categoryLabel: 'Tech',
});

const build = (events: CalendarEvent[], now = new Date('2026-12-13T06:00:00Z')) =>
	buildCalendar({ events, now, name: 'Nottingham Digital', description: 'Meetups, in Nottingham.' });

/** Undo folding, then split into logical content lines. */
const unfold = (ics: string) => ics.replace(/\r\n /g, '').split('\r\n');

describe('buildCalendar', () => {
	it('uses CRLF line endings throughout and ends with one', () => {
		const ics = build([calEvent()]);
		expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
		expect(ics.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
	});

	it('wraps the events in a calendar with the required headers', () => {
		const lines = unfold(build([calEvent()]));
		expect(lines[0]).toBe('BEGIN:VCALENDAR');
		expect(lines).toContain('VERSION:2.0');
		expect(lines).toContain('PRODID:-//Nottingham Digital//Events//EN');
		// Not an iTIP message: METHOD:PUBLISH would demand an ORGANIZER per event.
		expect(lines.some((l) => l.startsWith('METHOD'))).toBe(false);
		expect(lines).toContain('X-WR-CALDESC:Meetups\\, in Nottingham.');
		expect(lines.filter((l) => l === 'BEGIN:VEVENT')).toHaveLength(1);
	});

	it('writes UTC start, end and stamp', () => {
		const lines = unfold(build([calEvent({ end: '2027-01-12T20:30:00.000Z' })]));
		expect(lines).toContain('DTSTART:20270112T183000Z');
		expect(lines).toContain('DTEND:20270112T203000Z');
		expect(lines).toContain('DTSTAMP:20261213T060000Z');
		expect(lines.some((l) => l.startsWith('DURATION'))).toBe(false);
	});

	it('falls back to two hours, and says so, when no end is published', () => {
		const lines = unfold(build([calEvent()]));
		expect(lines).toContain('DURATION:PT2H');
		expect(lines.find((l) => l.startsWith('DESCRIPTION:'))).toContain('End time not published');
	});

	it('includes location when known, and leaves it out otherwise', () => {
		const withPlace = unfold(build([calEvent({ location: { name: 'Antenna', address: '9a Beck St' } })]));
		expect(withPlace).toContain('LOCATION:Antenna\\, 9a Beck St');
		expect(unfold(build([calEvent({ location: { online: true } })]))).toContain('LOCATION:Online');
		expect(unfold(build([calEvent()])).some((l) => l.startsWith('LOCATION'))).toBe(false);
	});

	it('cannot be broken out of by a hostile title', () => {
		const ics = build([calEvent({ title: 'x\r\nEND:VEVENT\r\nBEGIN:VEVENT\nSUMMARY:pwned' })]);
		const lines = unfold(ics);
		expect(lines.filter((l) => l === 'BEGIN:VEVENT')).toHaveLength(1);
		expect(lines.filter((l) => l.startsWith('SUMMARY'))).toHaveLength(1);
	});

	it('folds every physical line to at most 75 octets', () => {
		const long = 'TechFast — café ☕ edition, with a title long enough to fold several times over '.repeat(3);
		const ics = build([calEvent({ title: long })]);
		for (const line of ics.split('\r\n')) {
			expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
		}
		const summary = unfold(ics).find((l) => l.startsWith('SUMMARY:'));
		expect(summary).toBe(`SUMMARY:${escapeText(`Codebar: ${long}`)}`);
	});

	it('produces an empty but valid calendar with no events', () => {
		const lines = unfold(build([]));
		expect(lines.at(-2)).toBe('END:VCALENDAR');
		expect(lines).not.toContain('BEGIN:VEVENT');
	});
});

describe('eventUid', () => {
	it('is stable across builds and differs per occurrence of the same URL', () => {
		const a = calEvent().event;
		expect(eventUid(a)).toBe(eventUid({ ...a, title: 'Renamed' }));
		expect(eventUid(a)).not.toBe(eventUid({ ...a, date: '2027-02-09T18:30:00.000Z' }));
		expect(eventUid(a)).toMatch(/^[0-9a-f]{40}@nottingham\.digital$/);
	});
});

describe('escapeText', () => {
	it('escapes backslash, semicolon, comma and newlines', () => {
		// String.raw, so a lost backslash in a literal can't make this pass
		// silently ('\;' in JS is just ';').
		expect(escapeText('a\\b;c,d\ne\r\nf')).toBe(String.raw`a\\b\;c\,d\ne\nf`);
		expect(escapeText(';')).toBe(String.raw`\;`);
		expect(escapeText('a\u0085b\u2028c\u2029d')).toBe('a b c d');
	});
});

describe('foldLine', () => {
	it('leaves short lines alone', () => {
		expect(foldLine('SUMMARY:short')).toBe('SUMMARY:short');
	});

	it('never splits a multi-byte character', () => {
		const folded = foldLine(`SUMMARY:${'é'.repeat(100)}`);
		expect(folded).not.toContain('�');
		expect(folded.replace(/\r\n /g, '')).toBe(`SUMMARY:${'é'.repeat(100)}`);
	});
});

describe('eventSummary', () => {
	it('prefixes the group name unless the title already starts with it', () => {
		expect(eventSummary('December workshop', 'Codebar')).toBe('Codebar: December workshop');
		expect(eventSummary('codebar December', 'Codebar')).toBe('codebar December');
	});
});

describe('formatUtc', () => {
	it('formats as basic UTC date-time', () => {
		expect(formatUtc('2027-06-01T07:05:09.000Z')).toBe('20270601T070509Z');
	});
});
