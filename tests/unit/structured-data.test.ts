import { describe, expect, it } from 'vitest';
import {
	buildStructuredData,
	serializeJsonLd,
	type MeetupEntry,
} from '../../src/lib/structured-data';
import type { NextEvent } from '../../src/lib/events';

const meetup = (id: string, extra: Partial<MeetupEntry['data']> = {}): MeetupEntry => ({
	id,
	data: {
		name: `Group ${id}`,
		url: `https://${id}.example/`,
		summary: '  A group.\n',
		links: [{ label: 'Bluesky', url: `https://bsky.app/profile/${id}` }],
		...extra,
	},
});

const ev = (extra: Partial<NextEvent> = {}): NextEvent => ({
	title: 'Talk night',
	url: 'https://www.meetup.com/a/events/1/',
	date: '2027-01-12T18:30:00.000Z',
	...extra,
});

const build = (upcoming: { meetup: { id: string }; event: NextEvent }[] = [], meetups = [meetup('a'), meetup('b')]) =>
	buildStructuredData({
		meetups,
		upcoming,
		site: new URL('https://nottingham.digital'),
		siteName: 'Nottingham Digital',
		description: 'Meetups.',
	});

type Node = Record<string, any>;
const nodes = (data: ReturnType<typeof build>, type: string) =>
	(data['@graph'] as Node[]).filter((n) => n['@type'] === type);

describe('buildStructuredData', () => {
	it('has one WebSite and one Organization per meetup', () => {
		const data = build();
		expect(data['@context']).toBe('https://schema.org');
		expect(nodes(data, 'WebSite')).toHaveLength(1);
		const orgs = nodes(data, 'Organization');
		expect(orgs.map((o) => o['@id'])).toEqual([
			'https://nottingham.digital/#a',
			'https://nottingham.digital/#b',
		]);
		expect(orgs[0]).toMatchObject({
			name: 'Group a',
			url: 'https://a.example/',
			description: 'A group.',
			sameAs: ['https://bsky.app/profile/a'],
		});
	});

	it('links each Event to an Organization in the graph', () => {
		const data = build([{ meetup: { id: 'b' }, event: ev() }]);
		const [event] = nodes(data, 'Event');
		const ids = new Set(nodes(data, 'Organization').map((o) => o['@id']));
		expect(ids.has(event.organizer['@id'])).toBe(true);
		expect(event).toMatchObject({
			name: 'Talk night',
			url: 'https://www.meetup.com/a/events/1/',
			startDate: '2027-01-12T18:30:00.000Z',
			eventStatus: 'https://schema.org/EventScheduled',
		});
	});

	it('omits endDate when unknown and includes it when known', () => {
		expect(nodes(build([{ meetup: { id: 'a' }, event: ev() }]), 'Event')[0]).not.toHaveProperty('endDate');
		expect(
			nodes(build([{ meetup: { id: 'a' }, event: ev({ end: '2027-01-12T20:30:00.000Z' }) }]), 'Event')[0].endDate,
		).toBe('2027-01-12T20:30:00.000Z');
	});

	it('uses the venue when known, else the Nottingham locality', () => {
		const withVenue = nodes(build([{ meetup: { id: 'a' }, event: ev({ location: { name: 'Antenna', address: '9a Beck St' } }) }]), 'Event')[0];
		expect(withVenue.location).toEqual({ '@type': 'Place', name: 'Antenna', address: '9a Beck St' });
		expect(withVenue.eventAttendanceMode).toBe('https://schema.org/OfflineEventAttendanceMode');

		const fallback = nodes(build([{ meetup: { id: 'a' }, event: ev() }]), 'Event')[0];
		expect(fallback.location).toEqual({
			'@type': 'Place',
			name: 'Nottingham',
			address: { '@type': 'PostalAddress', addressLocality: 'Nottingham', addressCountry: 'GB' },
		});
	});

	it('marks online-only events with a VirtualLocation', () => {
		const event = nodes(build([{ meetup: { id: 'a' }, event: ev({ location: { online: true } }) }]), 'Event')[0];
		expect(event.eventAttendanceMode).toBe('https://schema.org/OnlineEventAttendanceMode');
		expect(event.location).toEqual({ '@type': 'VirtualLocation', url: 'https://www.meetup.com/a/events/1/' });
	});

	it('leaves non-web URLs from meetup files out of url and sameAs', () => {
		const [org] = nodes(
			build([], [meetup('a', { url: 'javascript:alert(1)', links: [{ label: 'x', url: 'data:text/html,hi' }] })]),
			'Organization',
		);
		expect(org).not.toHaveProperty('url');
		expect(org).not.toHaveProperty('sameAs');
	});
});

describe('serializeJsonLd', () => {
	it('cannot close the script element, and round-trips to the same data', () => {
		const data = { name: '</script><script>alert(1)</script> & <!-- x', sep: 'a\u2028b\u2029c' };
		const json = serializeJsonLd(data);
		expect(json).not.toMatch(/[<>&\u2028\u2029]/);
		expect(JSON.parse(json)).toEqual(data);
	});
});
