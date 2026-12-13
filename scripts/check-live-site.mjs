/**
 * Checks the *published* site rather than the build, and exits non-zero when
 * something is wrong. Run daily by .github/workflows/monitor.yml.
 *
 * GitHub Pages gives no server logs and nothing runs server-side, so the only
 * honest way to know the site is healthy is to fetch it and look. The checks
 * are aimed at the failure modes this site actually has:
 *
 *  - It is served at all (catches DNS, TLS and Pages misconfiguration).
 *  - The build stamp in <meta name="build-time"> is recent — the daily deploy
 *    in deploy.yml refreshes the next-event data, and a stale stamp is the only
 *    outward sign that the schedule has stopped running. GitHub disables
 *    scheduled workflows after 60 days without repo activity, silently.
 *  - Every meetup in src/content/meetups/ made it onto the page, so a broken
 *    build can't publish a half-empty directory unnoticed.
 *  - Enough groups still resolved a next event. scripts/fetch-next-events.mjs
 *    treats feed failures as non-fatal by design, so the feature can degrade to
 *    nothing while every deploy stays green. This is the check that notices.
 *  - /events.json is published as JSON, parses, and lists as many groups as
 *    the page shows. Nobody looks at it in a browser, so a broken feed would
 *    otherwise go unnoticed by everyone except the sites that consume it.
 *
 * Usage: node scripts/check-live-site.mjs [url]
 *   SITE_URL              override the URL (default https://nottingham.digital)
 *   MIN_NEXT_EVENTS       minimum groups with an upcoming event (default 3)
 *   MAX_BUILD_AGE_HOURS   how stale the build stamp may be (default 48)
 */
import { appendFile, readdir } from 'node:fs/promises';

const SITE_URL =
	process.argv[2] ?? process.env.SITE_URL ?? 'https://nottingham.digital';
const MIN_NEXT_EVENTS = Number(process.env.MIN_NEXT_EVENTS ?? 3);
const MAX_BUILD_AGE_HOURS = Number(process.env.MAX_BUILD_AGE_HOURS ?? 48);
const MEETUPS_DIR = new URL('../src/content/meetups/', import.meta.url);
const USER_AGENT = 'nottingham.digital site monitor';
const REQUEST_TIMEOUT_MS = 15_000;

/**
 * Two retries with a short backoff. A monitor that pages on one dropped
 * connection trains everyone to ignore it; a site that is down stays down
 * across all three attempts.
 *
 * Each attempt is bounded: `fetch` has no default timeout, and a server that
 * accepts the connection and then never answers — an ordinary way for a site
 * to be broken — would otherwise hang the job until Actions kills it hours
 * later, reported as a cancelled run rather than a failed check.
 */
async function fetchSite(url = SITE_URL) {
	let lastError;
	for (let attempt = 1; attempt <= 3; attempt++) {
		try {
			const res = await fetch(url, {
				headers: { 'User-Agent': USER_AGENT },
				redirect: 'follow',
				signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
			});
			if (res.status >= 500) {
				lastError = new Error(`HTTP ${res.status}`);
			} else {
				return res;
			}
		} catch (err) {
			lastError = err;
		}
		if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 2000));
	}
	throw lastError;
}

/**
 * How many meetup files the site should be showing. Read from the checkout, so
 * a manual run from a branch that adds or removes a meetup compares against
 * that branch rather than what is deployed; the scheduled run always uses the
 * default branch, where the two agree.
 *
 * @returns {Promise<number>}
 */
async function expectedMeetupCount() {
	const files = await readdir(MEETUPS_DIR);
	return files.filter((f) => f.endsWith('.yml')).length;
}

function countMatches(html, pattern) {
	return [...html.matchAll(pattern)].length;
}

async function main() {
	const checks = [];
	const fail = (name, detail) => checks.push({ name, ok: false, detail });
	const pass = (name, detail) => checks.push({ name, ok: true, detail });

	let res;
	try {
		res = await fetchSite();
	} catch (err) {
		const reason =
			err.name === 'TimeoutError'
				? `no response within ${REQUEST_TIMEOUT_MS / 1000}s`
				: err.message;
		fail('Reachable', `${SITE_URL} → ${reason}`);
		return report(checks);
	}

	const contentType = res.headers.get('content-type') ?? '';
	if (res.ok && contentType.includes('text/html')) {
		pass('Reachable', `HTTP ${res.status}, ${contentType.split(';')[0]}`);
	} else {
		fail('Reachable', `HTTP ${res.status}, content-type "${contentType}"`);
		return report(checks);
	}

	const html = await res.text();

	// Build freshness.
	const buildTime = html.match(
		/<meta\s+name="build-time"\s+content="([^"]+)"/i,
	)?.[1];
	const buildDate = buildTime ? new Date(buildTime) : null;
	if (!buildDate || Number.isNaN(buildDate.getTime())) {
		fail('Build freshness', 'no usable <meta name="build-time"> on the page');
	} else {
		const ageHours = (Date.now() - buildDate.getTime()) / 3_600_000;
		const detail = `built ${ageHours.toFixed(1)}h ago (${buildTime})`;
		if (ageHours > MAX_BUILD_AGE_HOURS) {
			fail(
				'Build freshness',
				`${detail} — older than ${MAX_BUILD_AGE_HOURS}h, so the daily deploy has stopped`,
			);
		} else {
			pass('Build freshness', detail);
		}
	}

	// Every meetup made it onto the page.
	const expected = await expectedMeetupCount();
	const rendered = countMatches(html, /<li[^>]*\sdata-category="/g);
	if (rendered >= expected) {
		pass('Meetups rendered', `${rendered} cards for ${expected} meetup files`);
	} else {
		fail(
			'Meetups rendered',
			`only ${rendered} cards for ${expected} meetup files`,
		);
	}

	// Next-event data still flowing.
	const withNextEvent = countMatches(html, /\sdata-next-event-date="[^"]+"/g);
	if (withNextEvent >= MIN_NEXT_EVENTS) {
		pass('Next events', `${withNextEvent} groups have an upcoming event`);
	} else {
		fail(
			'Next events',
			`only ${withNextEvent} groups have an upcoming event (expected at least ${MIN_NEXT_EVENTS}) — the feeds in scripts/fetch-next-events.mjs may have changed`,
		);
	}

	await checkEventsJson(rendered, pass, fail);

	return report(checks);
}

/**
 * /events.json is a public contract (see src/lib/feeds/events-json.ts). GitHub
 * Pages picks its Content-Type from the extension, which nothing in CI can
 * check, so the published header is checked here.
 */
async function checkEventsJson(renderedCards, pass, fail) {
	const url = new URL('/events.json', SITE_URL).href;
	let res;
	try {
		res = await fetchSite(url);
	} catch (err) {
		fail('events.json', `${url} → ${err.message}`);
		return;
	}
	const contentType = res.headers.get('content-type') ?? '';
	if (!res.ok || !contentType.includes('application/json')) {
		fail('events.json', `HTTP ${res.status}, content-type "${contentType}"`);
		return;
	}
	let json;
	try {
		json = await res.json();
	} catch (err) {
		fail('events.json', `does not parse: ${err.message}`);
		return;
	}
	const groups = Array.isArray(json?.groups) ? json.groups.length : -1;
	const events = Array.isArray(json?.events) ? json.events.length : -1;
	if (groups !== renderedCards || events < 0) {
		fail(
			'events.json',
			`${groups} groups and ${events} events, but the page shows ${renderedCards} cards`,
		);
	} else {
		pass('events.json', `${groups} groups, ${events} upcoming events`);
	}
}

/**
 * Details carry text from the response — a content-type header, the contents of
 * a meta tag — so they are neither trusted nor known to be table-safe. Pipes
 * and newlines would break the markdown table they land in, and the length cap
 * keeps a garbage response from flooding the summary.
 */
function cell(text) {
	const flat = String(text).replace(/[\r\n|]+/g, ' ').trim();
	return flat.length > 200 ? `${flat.slice(0, 197)}…` : flat;
}

async function report(checks) {
	const failed = checks.filter((c) => !c.ok);

	for (const check of checks) {
		console.log(`${check.ok ? 'PASS' : 'FAIL'}  ${check.name}: ${check.detail}`);
	}

	const summaryFile = process.env.GITHUB_STEP_SUMMARY;
	if (summaryFile) {
		const lines = [
			`### ${SITE_URL}`,
			'',
			'| | Check | Detail |',
			'| --- | --- | --- |',
			...checks.map(
				(c) => `| ${c.ok ? '✅' : '❌'} | ${c.name} | ${cell(c.detail)} |`,
			),
			'',
		];
		try {
			await appendFile(summaryFile, lines.join('\n') + '\n');
		} catch (err) {
			console.warn(`could not write job summary: ${err.message}`);
		}
	}

	if (failed.length > 0) {
		console.error(
			`\n${failed.length} of ${checks.length} checks failed for ${SITE_URL}.`,
		);
		process.exitCode = 1;
	} else {
		console.log(`\nAll ${checks.length} checks passed for ${SITE_URL}.`);
	}
}

await main();
