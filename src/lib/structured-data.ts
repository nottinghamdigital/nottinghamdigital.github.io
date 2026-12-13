/**
 * Builds the schema.org JSON-LD for the homepage: the site, one
 * Organization per meetup (complete, from the collection) and one Event per
 * known upcoming event (partial, from the scraped feeds), each Event pointing
 * at its organiser by `@id`. Pure so it can be unit tested; index.astro
 * renders it through `serializeJsonLd`.
 *
 * Google's event rich results require `location`. When a source didn't
 * publish a venue, the Event falls back to the locality — Nottingham, GB —
 * which is all the contributor guide promises ("Nottingham or the immediate
 * area"). That is true but coarse, and Google may decline a rich result for
 * it; it is never a guessed venue.
 */
import type { NextEvent } from './events';

export interface MeetupEntry {
	id: string;
	data: {
		name: string;
		url: string;
		summary: string;
		links: { label: string; url: string }[];
	};
}

const SCHEMA = 'https://schema.org';

/** Only http(s) URLs go into `url`/`sameAs`; meetup files are only checked for being a URL. */
const isWebUrl = (value: string) => /^https?:\/\//i.test(value);

function eventLocation(event: NextEvent) {
	const loc = event.location;
	if (loc?.online && !loc.name && !loc.address) {
		return {
			attendanceMode: `${SCHEMA}/OnlineEventAttendanceMode`,
			location: { '@type': 'VirtualLocation', url: event.url },
		};
	}
	const place: Record<string, unknown> = { '@type': 'Place' };
	if (loc?.name) place.name = loc.name;
	place.address = loc?.address
		? loc.address
		: {
				'@type': 'PostalAddress',
				addressLocality: 'Nottingham',
				addressCountry: 'GB',
			};
	if (!place.name) place.name = 'Nottingham';
	return {
		attendanceMode: loc?.online
			? `${SCHEMA}/MixedEventAttendanceMode`
			: `${SCHEMA}/OfflineEventAttendanceMode`,
		location: place,
	};
}

export function buildStructuredData(options: {
	meetups: readonly MeetupEntry[];
	upcoming: readonly { meetup: { id: string }; event: NextEvent }[];
	site: URL;
	siteName: string;
	description: string;
}) {
	const { meetups, upcoming, site, siteName, description } = options;
	const home = new URL('/', site).href;
	const orgId = (id: string) => `${home}#${encodeURIComponent(id)}`;

	return {
		'@context': SCHEMA,
		'@graph': [
			{
				'@type': 'WebSite',
				'@id': `${home}#site`,
				name: siteName,
				url: home,
				description,
				inLanguage: 'en-GB',
			},
			...meetups.map(({ id, data }) => {
				const sameAs = data.links.map((l) => l.url).filter(isWebUrl);
				return {
					'@type': 'Organization',
					'@id': orgId(id),
					name: data.name,
					...(isWebUrl(data.url) && { url: data.url }),
					description: data.summary.replace(/\s+/g, ' ').trim(),
					...(sameAs.length > 0 && { sameAs }),
				};
			}),
			...upcoming.map(({ meetup, event }) => {
				const { attendanceMode, location } = eventLocation(event);
				return {
					'@type': 'Event',
					name: event.title,
					url: event.url,
					startDate: event.date,
					...(event.end && { endDate: event.end }),
					eventStatus: `${SCHEMA}/EventScheduled`,
					eventAttendanceMode: attendanceMode,
					location,
					organizer: { '@id': orgId(meetup.id) },
				};
			}),
		],
	};
}

/**
 * JSON for an inline <script type="application/ld+json">. JSON.stringify
 * alone isn't safe there: a value containing `</script>` would end the
 * element and the rest would parse as HTML. Escaping `<`, `>` and `&` as
 * \u escapes keeps the JSON identical once parsed, and U+2028/U+2029 are
 * escaped for parsers that predate JSON being a subset of JS.
 */
export function serializeJsonLd(data: unknown): string {
	return JSON.stringify(data)
		.replace(/</g, '\\u003c')
		.replace(/>/g, '\\u003e')
		.replace(/&/g, '\\u0026')
		.replace(/[\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16)}`);
}
