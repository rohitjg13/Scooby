// Run: node scripts/parseExcel.check.ts
import { readFileSync } from 'node:fs';
import assert from 'node:assert';
import { parseExcelFile } from '../src/lib/parseExcel.ts';
import { isMajorElective, offeredTo } from '../src/lib/types.ts';

const buf = readFileSync('src/lib/data/Monsoon 2026 Timetable-final.xlsx');
const courses = parseExcelFile(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));

assert.ok(courses.length > 1000, `too few rows: ${courses.length}`);

// times must be clock strings, not Excel serial fractions
assert.ok(
	courses.every((c) => !c.startTime || /^\d{1,2}:\d{2}\s?(AM|PM)$/i.test(c.startTime)),
	'unformatted start times'
);

// a major course reaches its programme and its blocks; UWEs reach nobody by batch
const bio = courses.find((c) => c.courseCode === 'BIO1001-LEC1')!;
assert.ok(offeredTo(bio, ['BIO11']), 'block missed');
assert.ok(offeredTo(bio, ['BIO1YR']), 'programme missed');
assert.ok(!offeredTo(bio, ['CSD2YR']), 'leaked to other programme');

const uwe = courses.find((c) => c.courseType === 'UWE' && c.openAsUWE)!;
assert.equal(uwe.major, '', 'UWE should not be assigned to a batch');

// major electives keep their type and reach the programmes they list
const elective = courses.find((c) => c.courseCode === 'BIO323-LEC1')!;
assert.equal(elective.courseType, 'Major Elective');
assert.ok(offeredTo(elective, ['BIO3YR']) && offeredTo(elective, ['BIO4YR']));

assert.ok(!courses.some((c) => c.term === 'Both half'), '"Both half" not normalised');

console.log(`ok — Monsoon 2026: ${courses.length} rows`);

// --- Spring 2027 draft, the ERP export layout ---
const sbuf = readFileSync('src/lib/data/Spring 2027 Timetable-draft.xlsx');
const spring = parseExcelFile(sbuf.buffer.slice(sbuf.byteOffset, sbuf.byteOffset + sbuf.byteLength));
const rows = (code: string) => spring.filter((c) => c.courseCode === code);

assert.ok(spring.length > 1000, `too few rows: ${spring.length}`);
assert.ok(spring.every((c) => !c.startTime || /^\d{1,2}:\d{2} (AM|PM)$/.test(c.startTime)), 'unformatted start times');

// "TTh" splits into one row per day
assert.deepStrictEqual(rows('BIO1002-LEC1').map((c) => c.day), ['Tue', 'Thu']);
// every scheduled row starts before it ends, AM/PM slips included
assert.ok(spring.every((c) => !c.startTime || !c.endTime || timeToMins(c.startTime!) < timeToMins(c.endTime!)), 'start after end');
assert.equal(rows('ART342-PRAC1')[0].startTime, '3:30 PM'); // sheet says 3:30 AM
assert.equal(rows('MAT424-LEC1')[0].endTime, '10:00 AM'); // sheet says 10:00 PM
// cut-off names come back from courseTitles.json
assert.equal(rows('CCC359-LEC1')[0].courseName, 'Mental Health Beyond the Individual');
assert.equal(rows('BIO1002-LEC1')[0].courseName, 'Introduction to scientific literature');
// faculty without ERP ids or line breaks
assert.equal(rows('BIO1003-LEC1')[0].faculty, 'Ashutosh Singh');

// blocks reach their own block and their programme, not the next block
const lab = rows('BIO1003-PRAC1')[0];
assert.ok(offeredTo(lab, ['BIO11']) && offeredTo(lab, ['BIO1YR']) && !offeredTo(lab, ['BIO12']));
// the sheet's BS-BUSS1YR is the BSB1YR student group
assert.ok(rows('ASU-LEC1').length && offeredTo(rows('ASU-LEC1')[0], ['BSB1YR']));
// the codeless row under it is its tutorial
assert.equal(rows('ASU-TUT1')[0]?.courseName, 'Introduction to Sociology');
// backlog courses are opt-in, not on every ECE3YR timetable
assert.ok(!offeredTo(rows('ECE203-LEC1')[0], ['ECE3YR']));
// a lecture shared with its old code's backlog: core for ECE2YR, not for
// the ECE3YR/ECE4YR students the sheet also lists it as a backlog for
const coa = rows('ECE2009/ECE303-LEC1')[0];
assert.ok(offeredTo(coa, ['ECE21']) && offeredTo(coa, ['ECE2YR']));
assert.ok(!offeredTo(coa, ['ECE33']) && !offeredTo(coa, ['ECE3YR']) && !offeredTo(coa, ['ECE4YR']));
// UWEs and CCCs name no batch; electives stay electives
assert.ok(spring.filter((c) => /^(UWE|CCC)$/.test(c.courseType ?? '')).every((c) => c.major === ''));
assert.ok(isMajorElective(rows('BIO1002-LEC1')[0]) === false && rows('BIO1002-LEC1')[0].courseType === 'Major');
// "ISM101 cross-list with DOM2001 L2" keeps a code with no stray "-"
assert.ok(rows('ISM101-LEC1').length > 0);

// L:T:P and credits cover the whole course, on every one of its rows
for (const code of ['ECE2007/ECE207-LEC1', 'ECE2007/ECE207-PRAC1']) {
	assert.ok(rows(code).length, `${code} missing`);
	assert.ok(rows(code).every((c) => c.ltp === '3:0:1' && c.credits === 4), `${code} credits`);
}
// CCCs show neither
const cccs = spring.filter((c) => c.courseCode.startsWith('CCC'));
assert.ok(cccs.length > 0 && cccs.every((c) => !c.credits && !c.ltp), 'CCC has credits');
// no hours in the sheet -> nothing to show
assert.ok(spring.filter((c) => c.courseCode.startsWith('HIS402-')).every((c) => !c.credits && !c.ltp));

console.log(`ok — Spring 2027: ${spring.length} rows`);

function timeToMins(t: string) {
	const [, h, m, p] = t.match(/(\d+):(\d+) (AM|PM)/)!;
	return ((+h % 12) + (p === 'PM' ? 12 : 0)) * 60 + +m;
}
