import { expect, test } from '@playwright/test';

// Built from the same data as the homepage, so check it agrees with the
// built page rather than hardcoding counts.
test.describe('/calendar.ics', () => {
	test('is served as text/calendar with one event per upcoming event on the homepage', async ({
		page,
		request,
	}) => {
		await page.goto('/');
		const events = await page.locator('[data-next-events] li[data-event-date]').count();

		const res = await request.get('/calendar.ics');
		expect(res.status()).toBe(200);
		expect(res.headers()['content-type']).toContain('text/calendar');

		const ics = await res.text();
		expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
		expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
		expect(ics.match(/^BEGIN:VEVENT\r$/gm) ?? []).toHaveLength(events);
	});

	test('is linked from the footer and advertised in the head', async ({ page }) => {
		await page.goto('/');
		await expect(page.locator('[data-calendar-subscribe]')).toHaveAttribute(
			'href',
			'webcal://nottingham.digital/calendar.ics',
		);
		await expect(page.locator('footer a[href="/calendar.ics"]')).toHaveCount(1);
		await expect(
			page.locator('link[rel="alternate"][type="text/calendar"]'),
		).toHaveAttribute('href', '/calendar.ics');
	});
});
