// Pure helpers for scripts/fetch-next-events.mjs: pull an event's end time
// and venue out of what each source already returns. No network and no
// top-level side effects, so tests/unit/event-details.test.ts can import
// them (importing the fetcher itself would run it).
//
// Everything here is best-effort: a missing or odd field yields `undefined`,
// never a throw. The output is still scraped data: render it as escaped text
// only, and read it through the site's validating loader where one exists
// (src/lib/events.ts, added alongside this change).

/**
 * Finds the first schema.org Event in a page's JSON-LD blocks that `accept`
 * returns true for. Handles a bare object, an array of nodes and an
 * `@graph` (itself an array or a single object), since sites vary.
 * Unparseable blocks and rejected Events are skipped, so one broken block
 * can't hide a good one later on the page.
 * @param {string} html
 * @param {(event: Record<string, any>) => unknown} [accept]
 * @returns {Record<string, any> | null}
 */
export function findJsonLdEvent(html, accept = () => true) {
	// Any <script> whose type is JSON-LD, wherever the attribute sits and
	// however it's quoted: `<script id="x" type='application/ld+json'>` counts.
	for (const [, attrs, body] of html.matchAll(
		/<script\b([^>]*)>(.*?)<\/script(?=[\t\n\f\r />])[^>]*>/gis,
	)) {
		if (!/(?:^|\s)type\s*=\s*(["']?)application\/ld\+json\1(?=\s|\/|$)/i.test(attrs)) {
			continue;
		}
		let data;
		try {
			data = JSON.parse(body);
		} catch {
			continue; // not JSON, or not the block we want — try the next one
		}
		const nodes = [data]
			.flat()
			.flatMap((node) => [node?.['@graph'] ?? node].flat());
		const event = nodes.find(
			(n) => n && typeof n === 'object' && isType(n, 'Event') && accept(n),
		);
		if (event) return event;
	}
	return null;
}

/** `@type` can be a string or an array, and subtypes like "SocialEvent" count. */
function isType(node, suffix) {
	const types = [node?.['@type']].flat().filter((t) => typeof t === 'string');
	return types.some((t) => t === suffix || t.endsWith(suffix));
}

/** @returns {string | undefined} ISO string, or undefined if unparseable. */
export function toIso(value) {
	if (typeof value !== 'string' && !(value instanceof Date)) return undefined;
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

const text = (value) =>
	typeof value === 'string' && value.trim() ? value.trim() : undefined;

/**
 * schema.org `location` → `{ name?, address?, online? }`. Accepts a Place,
 * a VirtualLocation, a plain string, or an array mixing them (a hybrid
 * event lists both).
 * @returns {{ name?: string, address?: string, online?: boolean } | undefined}
 */
export function locationFromJsonLd(location) {
	const items = [location].flat().filter(Boolean);
	let name;
	let address;
	let online = false;
	for (const item of items) {
		if (typeof item === 'string') {
			address ??= text(item);
		} else if (isType(item, 'VirtualLocation')) {
			online = true;
		} else if (typeof item === 'object') {
			name ??= text(item.name);
			address ??= addressText(item.address);
		}
	}
	// Only keys with a value, so an empty Place reads as "no location".
	const result = {};
	if (name) result.name = name;
	if (address) result.address = address;
	if (online) result.online = true;
	return Object.keys(result).length > 0 ? result : undefined;
}

function addressText(address) {
	if (typeof address === 'string') return text(address);
	if (!address || typeof address !== 'object') return undefined;
	const parts = [
		address.streetAddress,
		address.addressLocality,
		address.postalCode,
	]
		.map(text)
		.filter(Boolean);
	return parts.length > 0 ? parts.join(', ') : undefined;
}

/**
 * An iCal DATE-TIME as Luma writes it: `20260908T180000Z` (UTC). Anything
 * else is passed to Date as a last resort.
 * @returns {Date | undefined}
 */
export function parseIcsDate(value) {
	const m = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/);
	const date = m
		? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]))
		: new Date(value);
	return Number.isNaN(date.getTime()) ? undefined : date;
}

/**
 * Luma's iCal LOCATION: an address when the venue is public, but a link
 * (the event page, or a meeting URL) when it's hidden until you register or
 * the event is online. A link says nothing reliable about the venue, so
 * it's dropped rather than guessed at.
 *
 * A scheme is a word, a colon and no space, so "Antenna: 9a Beck St" is
 * still kept as an address.
 */
export function locationFromIcs(value) {
	const address = text(value);
	// Any URI scheme, not just http(s), so a `javascript:` value can never be
	// read as an address by something that later turns it into a link.
	if (!address || /^[a-z][a-z0-9+.-]*:\S/i.test(address)) return undefined;
	return { address };
}
