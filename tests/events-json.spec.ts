import { expect, test } from '@playwright/test';

// The feeds are built from the same data as the homepage, which comes from
// live feeds at build time (see scripts/fetch-next-events.mjs). So these
// tests check that each feed agrees with the built page rather than
// hardcoding counts.

async function homepageCounts(page: import('@playwright/test').Page) {
	await page.goto('/');
	return {
		groups: await page.locator('#meetup-list > li').count(),
		events: await page.locator('[data-next-events] li[data-event-date]').count(),
		names: await page.locator('#meetup-list .p-name').allTextContents(),
	};
}

test.describe('/events.json', () => {
	test('is served as JSON and agrees with the homepage', async ({ page, request }) => {
		const counts = await homepageCounts(page);
		const res = await request.get('/events.json');
		expect(res.status()).toBe(200);
		expect(res.headers()['content-type']).toContain('application/json');

		const json = await res.json();
		expect(json.version).toBe(1);
		expect(Number.isNaN(Date.parse(json.generated))).toBe(false);
		expect(json.groups).toHaveLength(counts.groups);
		expect(json.groups.map((g: { name: string }) => g.name)).toEqual(counts.names);
		expect(json.events).toHaveLength(counts.events);

		const ids = new Set(json.groups.map((g: { id: string }) => g.id));
		for (const event of json.events) {
			expect(ids.has(event.group)).toBe(true);
			expect(event.url).toMatch(/^https?:\/\//);
		}
	});
});
