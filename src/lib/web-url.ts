import { z } from 'astro/zod';

/**
 * An absolute http(s) URL. Every URL in a meetup file ends up as an `href`
 * on the page (and in the feeds), so anything else — `javascript:`, `data:`,
 * `vbscript:` — would be stored XSS waiting on one approved PR. Plain
 * `z.string().url()` accepts all of those; this fails the build instead.
 */
export const webUrl = () =>
	z.url({
		protocol: /^https?$/,
		error: 'must be an http:// or https:// URL',
	});
