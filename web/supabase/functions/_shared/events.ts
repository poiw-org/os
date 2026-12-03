// Shared by the web app and the edge functions: where the lab is, and events as iCalendar (RFC 5545)
// for "Add to calendar" and the subscribable feed (the events-ics function).
export const LAB = 'po/iw lab · HMU Heraklion, K14';

export type EventRow = {
	id: string;
	title: string;
	description: string;
	starts_at: string;
	ends_at: string;
	location: string;
	/** The name of somewhere other than the lab, when location is 'place'. */
	place?: string | null;
	link: string | null;
};

/** Where it happens, as one line: the lab's address, the place's name, or an online link. */
export const whereText = (row: Pick<EventRow, 'location' | 'place' | 'link'>) =>
	row.location === 'online'
		? (row.link ?? 'Online')
		: row.location === 'place' && row.place
			? row.place
			: LAB;

// 20261210T160000Z
const stamp = (date: string | Date) =>
	new Date(date)
		.toISOString()
		.replace(/[-:]/g, '')
		.replace(/\.\d{3}/, '');
const text = (value: string) =>
	value
		.replace(/\\/g, '\\\\')
		.replace(/;/g, '\\;')
		.replace(/,/g, '\\,')
		.replace(/\r?\n/g, '\\n');

// Lines longer than 75 octets continue on the next line after a space, never inside a character.
function fold(line: string) {
	const encoder = new TextEncoder();
	let out = '';
	let size = 0;
	for (const char of line) {
		const bytes = encoder.encode(char).length;
		if (size + bytes > 75) {
			out += '\r\n ';
			size = 1;
		}
		out += char;
		size += bytes;
	}
	return out;
}

export function calendar(rows: EventRow[], name = 'po/iw', now = new Date()) {
	const lines = [
		'BEGIN:VCALENDAR',
		'VERSION:2.0',
		'PRODID:-//po/iw//events//EN',
		'CALSCALE:GREGORIAN',
		'METHOD:PUBLISH',
		`X-WR-CALNAME:${text(name)}`
	];
	for (const row of rows) {
		lines.push(
			'BEGIN:VEVENT',
			`UID:${row.id}@poiw.org`,
			`DTSTAMP:${stamp(now)}`,
			`DTSTART:${stamp(row.starts_at)}`,
			`DTEND:${stamp(row.ends_at)}`,
			`SUMMARY:${text(row.title)}`,
			`LOCATION:${text(whereText(row))}`
		);
		if (row.description) lines.push(`DESCRIPTION:${text(row.description)}`);
		// The database only allows https:// links without whitespace.
		if (row.link) lines.push(`URL:${row.link}`);
		lines.push('END:VEVENT');
	}
	lines.push('END:VCALENDAR');
	return lines.map(fold).join('\r\n') + '\r\n';
}
