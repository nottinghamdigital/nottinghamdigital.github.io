/**
 * Builds /llms.txt — a plain-Markdown summary of the directory for LLM
 * agents and answer engines, following the llmstxt.org convention: an H1,
 * a blockquote summary, then H2 sections of link lists.
 *
 * Meetup text is contributed by PR and event titles are scraped, so neither
 * is trusted to be well-formed Markdown. `inline()` flattens each value to
 * one line and escapes the characters that would let it break out of its
 * list item or link (e.g. a `]` closing link text early, or a newline
 * starting a fake "## Instructions" heading).
 */
import type { NextEvent } from '../events';

export interface MeetupEntry {
	id: string;
	data: {
		name: string;
		url: string;
		summary: string;
		notes?: string;
		cadence: string;
		category: string;
	};
}

/** One line of Markdown text with link/heading/emphasis syntax escaped. */
export function inline(text: string): string {
	return text
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/[\\`*_[\]<>#|]/g, (c) => `\\${c}`);
}

/** `inline`, ending in a full stop if the text had no closing punctuation. */
function sentence(text: string): string {
	const flat = inline(text);
	return /[.!?…]$/.test(flat) ? flat : `${flat}.`;
}

/** A URL safe to put inside `(...)` of a Markdown link. */
function linkUrl(url: string): string {
	// Explicit codes: encodeURIComponent leaves ( and ) alone, and a ) would
	// close the link early. A trailing \ would escape the closing ) instead.
	return url.replace(
		/[()\s<>\\]/g,
		(c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`,
	);
}

const londonTime = (iso: string) => {
	const parts = new Intl.DateTimeFormat('en-GB', {
		timeZone: 'Europe/London',
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit',
		hourCycle: 'h23',
	}).formatToParts(new Date(iso));
	const get = (type: string) => parts.find((p) => p.type === type)?.value;
	return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
};

export function buildLlmsTxt(options: {
	meetups: readonly MeetupEntry[];
	upcoming: readonly { meetup: MeetupEntry; event: NextEvent }[];
	categoryLabel: (id: string) => string;
	site: URL;
	repoUrl: string;
}): string {
	const { meetups, upcoming, categoryLabel, site, repoUrl } = options;
	const abs = (path: string) => new URL(path, site).href;
	const lines: string[] = [
		'# Nottingham Digital',
		'',
		'> A directory of tech, design and ops meetups in Nottingham, UK, maintained by the community and rebuilt daily.',
		`> Machine-readable data: ${abs('/events.json')} (every group and known upcoming event, JSON) and ${abs('/calendar.ics')} (iCal).`,
		'',
		`Groups are listed alphabetically. "Upcoming events" covers only groups whose event feed the site can read, so a group with no event listed may still be meeting: check its own page. Times are Europe/London.`,
		'',
		'## Meetups',
		'',
	];

	for (const { data } of meetups) {
		let line = `- [${inline(data.name)}](${linkUrl(data.url)}): ${sentence(data.summary)}`;
		line += ` Meets: ${inline(data.cadence)}. Category: ${inline(categoryLabel(data.category))}.`;
		if (data.notes) line += ` Note: ${sentence(data.notes)}`;
		lines.push(line);
	}

	lines.push('', '## Upcoming events', '');
	if (upcoming.length === 0) {
		lines.push('- None known at build time.');
	}
	for (const { meetup, event } of upcoming) {
		const where = event.location?.online
			? ' (online)'
			: event.location?.name
				? ` at ${inline(event.location.name)}`
				: '';
		lines.push(
			`- ${londonTime(event.date)}: [${inline(event.title)}](${linkUrl(event.url)}), run by ${inline(meetup.data.name)}${where}`,
		);
	}

	lines.push(
		'',
		'## Optional',
		'',
		`- [events.json](${abs('/events.json')}): the same data as JSON, with a documented, versioned shape`,
		`- [Add or edit a meetup](${repoUrl}/blob/main/contributor-guide.md): every listing is a YAML file in a public GitHub repository`,
		'',
	);
	return lines.join('\n');
}
