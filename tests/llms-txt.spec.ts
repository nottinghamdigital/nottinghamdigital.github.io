import { expect, test } from '@playwright/test';

// Built from the same data as the homepage, so check it agrees with the
// built page rather than hardcoding names or counts.
test.describe('/llms.txt', () => {
	test('is served as text and lists every group and event on the homepage', async ({
		page,
		request,
	}) => {
		await page.goto('/');
		const groups = await page.locator('#meetup-list > li').count();
		const events = await page.locator('[data-next-events] li[data-event-date]').count();

		const res = await request.get('/llms.txt');
		expect(res.status()).toBe(200);
		expect(res.headers()['content-type']).toContain('text/plain');

		const txt = await res.text();
		expect(txt.startsWith('# Nottingham Digital\n')).toBe(true);
		const section = (name: string) =>
			txt.split(`## ${name}\n`)[1].split('\n## ')[0];
		expect(section('Meetups').match(/^- \[/gm)).toHaveLength(groups);
		expect(section('Upcoming events').match(/^- \d{4}-/gm) ?? []).toHaveLength(events);
	});
});
