import { describe, expect, it } from 'vitest';
import {
	cleanUrl,
	joinEvents,
	sanitizeNextEvents,
	withoutPast,
} from '../../src/lib/events';

const event = (overrides: Record<string, unknown> = {}) => ({
	title: 'December workshop',
	url: 'https://www.meetup.com/codebar-nottingham/events/1/',
	date: '2026-12-15T18:30:00.000Z',
	...overrides,
});

describe('sanitizeNextEvents', () => {
	it('keeps well-formed events and normalises dates to ISO UTC', () => {
		const result = sanitizeNextEvents({
			codebar: [event({ date: '2026-12-15T18:30:00+00:00' })],
		});
		expect(result).toEqual({ codebar: [event()] });
	});

	it('returns {} for anything that is not an object map', () => {
		expect(sanitizeNextEvents(null)).toEqual({});
		expect(sanitizeNextEvents([event()])).toEqual({});
		expect(sanitizeNextEvents('nope')).toEqual({});
	});

	it.each([
		['javascript: URL', { url: 'javascript:alert(1)' }],
		['data: URL', { url: 'data:text/html,<script>alert(1)</script>' }],
		['relative URL', { url: '/events/1' }],
		['missing title', { title: '' }],
		['non-string title', { title: 42 }],
		['unparseable date', { date: 'Thursday, 15th September' }],
	])('drops an event with a %s', (_, overrides) => {
		expect(sanitizeNextEvents({ codebar: [event(overrides)] })).toEqual({});
	});

	it('collapses whitespace and control characters in titles', () => {
		const result = sanitizeNextEvents({
			codebar: [event({ title: '  Line one\r\nBEGIN:VEVENT\t x\u0007 ' })],
		});
		expect(result.codebar[0].title).toBe('Line one BEGIN:VEVENT x');
	});

	it('truncates very long titles', () => {
		const result = sanitizeNextEvents({
			codebar: [event({ title: 'x'.repeat(1000) })],
		});
		expect(result.codebar[0].title.length).toBe(300);
	});

	it('keeps optional end and location only when they are valid', () => {
		const result = sanitizeNextEvents({
			good: [
				event({
					end: '2026-12-15T20:30:00Z',
					location: { name: 'Antenna', address: 'Beck St', online: true, extra: 'x' },
				}),
			],
			bad: [event({ end: '2026-12-15T17:00:00Z', location: { name: 7 } })],
		});
		expect(result.good[0].end).toBe('2026-12-15T20:30:00.000Z');
		expect(result.good[0].location).toEqual({
			name: 'Antenna',
			address: 'Beck St',
			online: true,
		});
		expect(result.bad[0]).not.toHaveProperty('end');
		expect(result.bad[0]).not.toHaveProperty('location');
	});

	it('sorts each group soonest first', () => {
		const result = sanitizeNextEvents({
			g: [event({ date: '2026-12-20T18:00:00Z' }), event({ date: '2026-12-14T18:00:00Z' })],
		});
		expect(result.g.map((e) => e.date)).toEqual([
			'2026-12-14T18:00:00.000Z',
			'2026-12-20T18:00:00.000Z',
		]);
	});
});

describe('cleanUrl', () => {
	it('accepts http and https only', () => {
		expect(cleanUrl('https://luma.com/x')).toBe('https://luma.com/x');
		expect(cleanUrl('http://example.org/')).toBe('http://example.org/');
		expect(cleanUrl('ftp://example.org/')).toBeUndefined();
		expect(cleanUrl(' JavaScript:alert(1)')).toBeUndefined();
	});
});

describe('withoutPast', () => {
	it('drops events at or before now, and groups left empty', () => {
		const now = new Date('2026-12-15T18:30:00Z');
		const result = withoutPast(
			{
				a: [event({ date: now.toISOString() })],
				b: [event({ date: '2026-12-14T00:00:00Z' }), event({ date: '2026-12-16T00:00:00Z' })],
			},
			now,
		);
		expect(Object.keys(result)).toEqual(['b']);
		expect(result.b).toHaveLength(1);
	});
});

describe('joinEvents', () => {
	it('flattens every group\'s events, soonest first, keeping the meetup', () => {
		const meetups = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
		const joined = joinEvents(meetups, {
			a: [event({ date: '2026-12-20T00:00:00Z' })],
			b: [event({ date: '2026-12-14T00:00:00Z' }), event({ date: '2026-12-30T00:00:00Z' })],
		});
		expect(joined.map((j) => j.meetup.id)).toEqual(['b', 'a', 'b']);
	});
});
