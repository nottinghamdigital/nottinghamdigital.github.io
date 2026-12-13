import { describe, expect, it } from 'vitest';
import { webUrl } from '../../src/lib/web-url';

describe('webUrl', () => {
	it.each(['https://codebar.io', 'http://example.org/path?q=1', 'https://www.meetup.com/NottAgile/'])(
		'accepts %s',
		(url) => {
			expect(webUrl().safeParse(url).success).toBe(true);
		},
	);

	it.each([
		'javascript:alert(1)',
		'JavaScript:alert(1)',
		'data:text/html,<script>alert(1)</script>',
		'vbscript:msgbox(1)',
		'ftp://example.org/',
		'mailto:hi@example.org',
		'/relative/path',
		'not a url',
	])('rejects %s', (url) => {
		expect(webUrl().safeParse(url).success).toBe(false);
	});
});
