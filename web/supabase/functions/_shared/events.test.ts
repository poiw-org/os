// Run with: node --test supabase/functions/_shared/events.test.ts   (from web/)
import assert from 'node:assert/strict';
import test from 'node:test';
import { calendar, LAB } from './events.ts';

const row = {
	id: 'e0000000-0000-4000-8000-000000000001',
	title: 'Soldering night; bring flux, please',
	description: 'Line one\nline two',
	starts_at: '2026-12-10T18:00:00+02:00',
	ends_at: '2026-12-10T21:00:00+02:00',
	location: 'lab',
	link: null
};

const unfold = (ics: string) => ics.replace(/\r\n /g, '');

test('an event becomes a VEVENT in UTC with escaped text and CRLF lines', () => {
	const ics = calendar([row], 'po/iw', new Date('2026-12-01T00:00:00Z'));
	assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n'));
	assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
	assert.equal(ics.replace(/\r\n/g, '').includes('\n'), false);
	const lines = unfold(ics).split('\r\n');
	assert.ok(lines.includes('DTSTART:20261210T160000Z'));
	assert.ok(lines.includes('DTEND:20261210T190000Z'));
	assert.ok(lines.includes('DTSTAMP:20261201T000000Z'));
	assert.ok(lines.includes('SUMMARY:Soldering night\\; bring flux\\, please'));
	assert.ok(lines.includes('DESCRIPTION:Line one\\nline two'));
	assert.ok(lines.includes(`LOCATION:${LAB.replace(/,/g, '\\,')}`));
	assert.ok(lines.includes(`UID:${row.id}@poiw.org`));
});

test('long lines fold at 75 octets without splitting a Greek letter', () => {
	const title = 'Βραδιά κολλήσεων '.repeat(10).trim();
	const ics = calendar([{ ...row, title, location: 'online', link: 'https://meet.example/x' }]);
	for (const line of ics.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75, line);
	const lines = unfold(ics).split('\r\n');
	assert.ok(lines.includes(`SUMMARY:${title}`));
	assert.ok(lines.includes('LOCATION:https://meet.example/x'));
	assert.ok(lines.includes('URL:https://meet.example/x'));
});

test("an event somewhere else is located by its place name", () => {
	const lines = unfold(calendar([{ ...row, location: 'place', place: 'Port, pier 2' }])).split('\r\n');
	assert.ok(lines.includes('LOCATION:Port\\, pier 2'));
});
