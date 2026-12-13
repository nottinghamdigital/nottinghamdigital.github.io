import { expect, test } from '@playwright/test';

// Built from the same data as the cards, so check the two agree rather than
// hardcoding counts (event data is live; see scripts/fetch-next-events.mjs).
test.describe('schema.org JSON-LD', () => {
	test('has one Organization per card and one Event per listed upcoming event', async ({
		page,
	}) => {
		await page.goto('/');
		const scripts = page.locator('head script[type="application/ld+json"]');
		await expect(scripts).toHaveCount(1);

		const data = JSON.parse((await scripts.textContent()) ?? '');
		const graph: Record<string, any>[] = data['@graph'];
		const of = (type: string) => graph.filter((n) => n['@type'] === type);

		const names = await page.locator('#meetup-list .p-name').allTextContents();
		expect(of('Organization').map((o) => o.name)).toEqual(names);

		const eventDates = await page
			.locator('[data-next-events] li[data-event-date]')
			.evaluateAll((els) => els.map((el) => el.getAttribute('data-event-date')).sort());
		expect(of('Event').map((e) => e.startDate).sort()).toEqual(eventDates);

		const orgIds = new Set(of('Organization').map((o) => o['@id']));
		for (const event of of('Event')) {
			expect(orgIds.has(event.organizer['@id'])).toBe(true);
			expect(event.location).toBeTruthy();
		}
	});
});
