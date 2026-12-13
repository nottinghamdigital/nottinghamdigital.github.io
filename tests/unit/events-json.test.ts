import { describe, expect, it } from 'vitest';
import { buildEventsJson, type MeetupEntry } from '../../src/lib/feeds/events-json';

const meetup = (id: string, extra: Partial<MeetupEntry['data']> = {}): MeetupEntry => ({
	id,
	data: {
		name: id.toUpperCase(),
		url: `https://${id}.example/`,
		summary: '  A group.  ',
		cadence: 'Monthly',
		category: 'tech',
		links: [],
		...extra,
	},
});

const build = (overrides: Partial<Parameters<typeof buildEventsJson>[0]> = {}) =>
	buildEventsJson({
		meetups: [meetup('a'), meetup('b', { events: 'https://luma.com/b', notes: 'Book ahead.' })],
		upcoming: [
			{
				meetup: { id: 'b' },
				event: {
					title: 'B night',
					url: 'https://luma.com/b-1',
					date: '2027-01-08T18:00:00.000Z',
					end: '2027-01-08T20:00:00.000Z',
					location: { name: 'Antenna' },
				},
			},
			{ meetup: { id: 'a' }, event: { title: 'A night', url: 'https://a.example/1', date: '2027-01-09T18:00:00.000Z' } },
		],
		generated: new Date('2026-12-13T06:00:00Z'),
		site: new URL('https://nottingham.digital'),
		...overrides,
	});

describe('buildEventsJson', () => {
	it('carries the version, build time and home page', () => {
		const json = build();
		expect(json.version).toBe(1);
		expect(json.generated).toBe('2026-12-13T06:00:00.000Z');
		expect(json.home_page_url).toBe('https://nottingham.digital/');
	});

	it('lists every group, omitting optional keys that are unset', () => {
		const [a, b] = build().groups;
		expect(a).toEqual({
			id: 'a',
			name: 'A',
			url: 'https://a.example/',
			summary: 'A group.',
			cadence: 'Monthly',
			category: 'tech',
			links: [],
		});
		expect(b.events_url).toBe('https://luma.com/b');
		expect(b.notes).toBe('Book ahead.');
	});

	it('keeps event order and links each event to its group id', () => {
		const { events } = build();
		expect(events.map((e) => e.group)).toEqual(['b', 'a']);
		expect(events[0]).toEqual({
			title: 'B night',
			url: 'https://luma.com/b-1',
			start: '2027-01-08T18:00:00.000Z',
			end: '2027-01-08T20:00:00.000Z',
			location: { name: 'Antenna' },
			group: 'b',
		});
		expect(events[1]).not.toHaveProperty('end');
		expect(events[1]).not.toHaveProperty('location');
	});

	it('every event group refers to a listed group', () => {
		const json = build();
		const ids = new Set(json.groups.map((g) => g.id));
		expect(json.events.every((e) => ids.has(e.group))).toBe(true);
	});

	it('is valid JSON when serialised, with no events', () => {
		const json = build({ upcoming: [] });
		expect(JSON.parse(JSON.stringify(json)).events).toEqual([]);
	});
});
