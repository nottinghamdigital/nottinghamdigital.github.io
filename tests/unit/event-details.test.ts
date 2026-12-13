import { describe, expect, it } from 'vitest';
import {
	findJsonLdEvent,
	locationFromIcs,
	locationFromJsonLd,
	parseIcsDate,
	toIso,
} from '../../scripts/lib/event-details.mjs';

const page = (...blocks: unknown[]) =>
	blocks
		.map((b) => `<script type="application/ld+json">${typeof b === 'string' ? b : JSON.stringify(b)}</script>`)
		.join('\n');

describe('findJsonLdEvent', () => {
	it.each([
		['another attribute before type', `<script id="event-schema" type="application/ld+json">`],
		['single quotes', `<script type='application/ld+json'>`],
		['no quotes and upper case', `<SCRIPT TYPE=application/ld+json>`],
		['spaces around =', `<script data-x="1" type = "application/ld+json" nonce="n">`],
	])('finds a JSON-LD block with %s', (_, open) => {
		const html = `${open}${JSON.stringify({ '@type': 'Event', name: 'X' })}</script>`;
		expect(findJsonLdEvent(html)?.name).toBe('X');
	});

	it('accepts any end-tag form the HTML parser would', () => {
		const event = JSON.stringify({ '@type': 'Event', name: 'X' });
		for (const close of ['</script >', '</SCRIPT>', '</script\t\n bar>']) {
			expect(findJsonLdEvent(`<script type="application/ld+json">${event}${close}`)?.name).toBe('X');
		}
	});

	it('ignores scripts that are not JSON-LD', () => {
		const event = JSON.stringify({ '@type': 'Event', name: 'X' });
		for (const open of [
			'<script>',
			'<script type="application/json">',
			'<script type="application/ld+jsonx">',
			'<script data-type="application/ld+json">',
		]) {
			expect(findJsonLdEvent(`${open}${event}</script>`)).toBeNull();
		}
	});

	it('finds a bare Event, skipping unparseable and non-Event blocks', () => {
		const html = page('{not json', { '@type': 'Organization' }, { '@type': 'Event', name: 'Talk' });
		expect(findJsonLdEvent(html)?.name).toBe('Talk');
	});

	it('finds an Event in an array or @graph, including subtypes', () => {
		expect(findJsonLdEvent(page([{ '@type': 'WebPage' }, { '@type': 'Event', name: 'A' }]))?.name).toBe('A');
		expect(findJsonLdEvent(page({ '@graph': [{ '@type': ['Thing', 'SocialEvent'], name: 'B' }] }))?.name).toBe('B');
	});

	it('handles an @graph that is a single object, not an array', () => {
		expect(findJsonLdEvent(page({ '@graph': { '@type': 'Event', name: 'Solo' } }))?.name).toBe('Solo');
		expect(findJsonLdEvent(page({ '@graph': { '@type': 'WebPage' } }))).toBeNull();
	});

	it('does not throw on null, primitive or nested-array JSON-LD', () => {
		expect(() => findJsonLdEvent(page('null', '42', '"x"', [[null]]))).not.toThrow();
		expect(findJsonLdEvent(page([{ '@graph': [{ '@type': 'Event', name: 'Nested' }] }]))?.name).toBe('Nested');
	});

	it('skips Events the caller rejects, so a broken block cannot hide a good one', () => {
		const html = page(
			{ '@type': 'Event', name: 'No date' },
			{ '@type': 'Event', name: 'Bad date', startDate: 'TBC' },
			{ '@type': 'Event', name: 'Good', startDate: '2027-01-12T18:30:00Z' },
		);
		expect(findJsonLdEvent(html, (e) => toIso(e.startDate))?.name).toBe('Good');
		// Without a predicate (Eventbrite's location lookup), the first Event wins.
		expect(findJsonLdEvent(html)?.name).toBe('No date');
	});

	it('returns null when there is no Event', () => {
		expect(findJsonLdEvent('<html></html>')).toBeNull();
		expect(findJsonLdEvent(page({ '@type': 'Organization' }))).toBeNull();
	});
});

describe('locationFromJsonLd', () => {
	it('reads a Place with a structured address (meetup.com style)', () => {
		expect(
			locationFromJsonLd({
				'@type': 'Place',
				name: 'Antenna',
				address: {
					'@type': 'PostalAddress',
					streetAddress: '9a Beck Street',
					addressLocality: 'Nottingham',
					postalCode: 'NG1 1EQ',
					addressCountry: 'GB',
				},
			}),
		).toEqual({ name: 'Antenna', address: '9a Beck Street, Nottingham, NG1 1EQ' });
	});

	it('reads a VirtualLocation as online, and a hybrid array as both', () => {
		expect(locationFromJsonLd({ '@type': 'VirtualLocation', url: 'https://x' })).toEqual({ online: true });
		expect(
			locationFromJsonLd([
				{ '@type': 'Place', name: 'Antenna', address: 'Beck St' },
				{ '@type': 'VirtualLocation' },
			]),
		).toEqual({ name: 'Antenna', address: 'Beck St', online: true });
	});

	it('returns undefined for missing or empty locations', () => {
		expect(locationFromJsonLd(undefined)).toBeUndefined();
		expect(locationFromJsonLd({ '@type': 'Place', name: '  ' })).toBeUndefined();
		expect(locationFromJsonLd(42)).toBeUndefined();
	});
});

describe('parseIcsDate', () => {
	it('parses Luma UTC date-times', () => {
		expect(parseIcsDate('20260908T180000Z')?.toISOString()).toBe('2026-09-08T18:00:00.000Z');
	});

	it('returns undefined for garbage', () => {
		expect(parseIcsDate('soon')).toBeUndefined();
	});
});

describe('locationFromIcs', () => {
	it('keeps an address and drops a link', () => {
		expect(locationFromIcs('Antenna, 9a Beck St, Nottingham')).toEqual({ address: 'Antenna, 9a Beck St, Nottingham' });
		expect(locationFromIcs('https://luma.com/abc123')).toBeUndefined();
		expect(locationFromIcs('javascript:alert(1)')).toBeUndefined();
		expect(locationFromIcs('zoommtg://zoom.us/join?x=1')).toBeUndefined();
		expect(locationFromIcs('Antenna: 9a Beck St')).toEqual({ address: 'Antenna: 9a Beck St' });
		expect(locationFromIcs('  ')).toBeUndefined();
	});
});

describe('toIso', () => {
	it('normalises parseable dates and rejects the rest', () => {
		expect(toIso('2027-01-08T08:00:00+00:00')).toBe('2027-01-08T08:00:00.000Z');
		expect(toIso('nope')).toBeUndefined();
		expect(toIso(undefined)).toBeUndefined();
	});
});
