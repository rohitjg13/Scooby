import * as XLSX from 'xlsx';
import type { Course } from './types.ts';
import { expandBatchCodes, minutesToTime, programmeOf, timeToMinutes } from './types.ts';
import fullTitles from './data/courseTitles.json' with { type: 'json' };

// Most time cells format as "10:10 AM", a few as 24h "13:00:00". One shape out.
const clock = (raw: string) => (raw ? minutesToTime(timeToMinutes(raw)) : '');

type Row = Record<string, string>;

// Two layouts have been published so far. The header row tells them apart:
// the ERP export (Spring 2027) has "Course Name" and a single "Major" column,
// the Monsoon 2026 sheet "Course Title" and a column per kind of programme.
export function parseExcelFile(buffer: ArrayBuffer): Course[] {
    const workbook = XLSX.read(buffer, { type: 'array' });
    const worksheet = workbook.Sheets[workbook.SheetNames[0]];
    // raw:false so the time columns come back as "10:10 AM", not 0.4236…
    const rows = XLSX.utils.sheet_to_json<Row>(worksheet, { raw: false, defval: '' });

    const courses = rows.length > 0 && 'Course Name' in rows[0] ? erpRows(rows) : monsoonRows(rows);
    return courses
        .filter((course) => course.courseCode && course.courseCode !== '-')
        .map((course, index) => ({ ...course, sno: index + 1 }));
}

// The Monsoon 2026 sheet: one row per class meeting, columns
//   Course Code | Course Title | School | Department | Major for Programme |
//   Course Type | Open as UWE | Component | Section | Major Elective for
//   Programmes | Student Block | Term | Day | Start Time | End Time | Room |
//   Instructor(s)
function monsoonRows(rows: Row[]): Course[] {
    return rows.map((row) => {
        const get = (key: string) => (row[key] ?? '').toString().trim();

        // Who the row is for: the programme it is a major requirement of,
        // the programmes it is a major elective for, and any student blocks
        // it is split across. UWEs and CCCs name none of these — open to
        // all, found by search, so they stay opt-in.
        const blocks = expandBatchCodes(get('Student Block')).filter((b) => /\d/.test(b));
        const major = [
            ...new Set([
                ...expandBatchCodes(get('Major for Programme')),
                ...expandBatchCodes(get('Major Elective for Programmes')),
                ...blocks
            ])
        ];

        const section = get('Section');
        const code = get('Course Code');
        const term = get('Term');

        return {
            sno: 0,
            courseCode: section ? `${code}-${section}` : code,
            courseName: get('Course Title'),
            // ponytail: the sheet has no credit hours column
            credits: 0,
            faculty: get('Instructor(s)'),
            slot: section,
            room: get('Room'),
            major: major.join(', '),
            blocks: blocks.join(', '),
            day: get('Day'),
            startTime: clock(get('Start Time')),
            endTime: clock(get('End Time')),
            courseType: get('Course Type'),
            component: get('Component'),
            openAsUWE: get('Open as UWE').toLowerCase() === 'yes',
            // "Both half" already covers the whole semester — one class in
            // the slot all term, not two halves to reconcile.
            term: term === 'Both half' ? 'Full semester' : term
        };
    });
}

// The ERP export (Spring 2027 draft): one row per section, columns
//   Course Name | Course Code | Component | Major | Faculty | Room | Day |
//   Start Time | End Time | Seats | L/T/P Hour | Slot | Type | Open as UWE | …
// A row meets on several days at once ("TTh", "MWF"), so it is split into one
// row per day, the shape every other source has and the planner expects.
function erpRows(rows: Row[]): Course[] {
    const get = (row: Row, key: string) => (row[key] ?? '').toString().replace(/\s+/g, ' ').trim();

    // A blank Type is filled from the course's other rows (a PRAC left blank
    // under a typed LEC), else from the Major column for UWEs and CCCs.
    const typeOf = new Map<string, string>();
    for (const row of rows) {
        const code = courseCodeOf(get(row, 'Course Code'));
        const type = get(row, 'Type');
        if (code && type && !typeOf.has(code)) typeOf.set(code, type);
    }

    // A lecture can be shared between a core course and its old code's
    // backlog: "ECE2009/ECE303" LEC1 lists ECE2YR ECE3YR ECE4YR as Major,
    // while a separate ECE303 row lists the same programmes as a Backlog
    // Course. A programme named in such a backlog row only repeats the
    // course, so it is not put on its timetable, unless it has block sections
    // of its own (ECE21..ECE25 have the PRACs, so it is ECE2YR's core).
    const backlogFor = new Map<string, Set<string>>(); // alias -> programmes
    const ownBlocksOf = new Map<string, Set<string>>(); // alias -> programmes
    for (const row of rows) {
        const aliases = aliasesOf(get(row, 'Course Code'));
        const codes = batchCodesOf(get(row, 'Major'));
        const into = (m: Map<string, Set<string>>, values: string[]) => {
            for (const a of aliases) for (const v of values) (m.get(a) ?? m.set(a, new Set()).get(a)!).add(v);
        };
        if (/backlog/i.test(get(row, 'Type'))) into(backlogFor, codes.filter((c) => c.endsWith('YR')));
        else into(ownBlocksOf, codes.filter((c) => !c.endsWith('YR')).map(programmeOf).filter(Boolean));
    }
    const onlyRepeating = (aliases: string[], programme: string) =>
        aliases.some((a) => backlogFor.get(a)?.has(programme)) &&
        !aliases.some((a) => ownBlocksOf.get(a)?.has(programme));

    const out: Course[] = [];
    const hoursOf = new Map<string, Record<string, number>>(); // code -> LEC/TUT/PRAC hours
    let prev = { code: '', name: '' };
    for (const row of rows) {
        const aliases = aliasesOf(get(row, 'Course Code'));
        let code = courseCodeOf(get(row, 'Course Code'));
        let name = get(row, 'Course Name');
        const section = get(row, 'Component').toUpperCase(); // "LEC1"
        if (!section) continue; // blank and stray rows
        // A row with neither code nor name continues the course above it
        // (a TUT1 under its LEC1).
        if (!code && !name) ({ code, name } = prev);
        prev = { code, name };
        name = fullTitleOf(aliases.length ? aliases : [code]) ?? name;

        // Each row has only its own component's weekly hours. Sections of one
        // component are alternatives, so they don't add up.
        const component = section.replace(/\d+$/, '');
        const hours = hoursOf.get(code) ?? {};
        hours[component] = Math.max(hours[component] ?? 0, Number(get(row, 'L/T/P Hour')) || 0);
        hoursOf.set(code, hours);

        const majorCol = get(row, 'Major').toUpperCase();
        const type =
            get(row, 'Type') || typeOf.get(code) || (/^(UWE|CCC)$/.test(majorCol) ? majorCol : '');

        // Batch codes as written: "CSD11 MED11", "ECO3YR/ENF3YR",
        // "For BMS3YR & BMS4YR Backlog". UWE and CCC carry no digits, so
        // they name nobody and stay opt-in.
        const codes = batchCodesOf(majorCol);
        // Backlog courses are for the few repeating them, not the whole
        // programme they list, so they are found by search like a UWE.
        const listed = /backlog/i.test(type) ? [] : codes.filter((c) => !onlyRepeating(aliases, c));
        const blocks = listed.filter((c) => !c.endsWith('YR'));
        // A block is in its programme: a row for CSD21 is a CSD2YR row too,
        // for someone who only gave their programme.
        const major = [...new Set([...listed, ...blocks.map(programmeOf).filter(Boolean)])];

        const [start, end] = fixTimes(get(row, 'Start Time'), get(row, 'End Time'));
        const base: Course = {
            sno: 0,
            courseCode: `${code}-${section}`,
            courseName: name,
            credits: 0, // filled in below (not for CCCs), once every component is read
            faculty: facultyOf(row['Faculty'] ?? ''),
            slot: section,
            room: get(row, 'Room'),
            major: major.join(', '),
            blocks: blocks.join(', '),
            day: '',
            startTime: start,
            endTime: end,
            courseType: type,
            component,
            openAsUWE: get(row, 'Open as UWE').toLowerCase() === 'yes',
            // the export has no term column; every section runs all semester
            term: 'Full semester'
        };

        const days = daysOf(get(row, 'Day'));
        // "No scheduling required" (projects, theses) stays as one timeless row
        if (days.length === 0) out.push(base);
        for (const day of days) out.push({ ...base, day });
    }
    // CCCs show no credits or L:T:P, on purpose.
    return out.map((c) =>
        c.courseCode.startsWith('CCC')
            ? c
            : { ...c, ...creditsFrom(hoursOf.get(c.courseCode.split('-')[0]) ?? {}) }
    );
}

// Weekly hours -> L:T:P and credits. Two lab hours make one credit, so LEC 3 +
// PRAC 2 is 3:0:1, 4 credits. No hours in the sheet -> no L:T:P.
// ponytail: worked out, not published. Odd lab hours give halves (BIO206 comes
// out 3.5, really 3); use a real credits column if the sheet ever gets one.
function creditsFrom({ LEC = 0, TUT = 0, PRAC = 0 }: Record<string, number>) {
    const credits = LEC + TUT + PRAC / 2;
    return credits ? { credits, ltp: `${LEC}:${TUT}:${PRAC / 2}` } : { credits: 0 };
}

// "ISM101 cross-list with DOM2001 L2" -> "ISM101": the code is the first word,
// and a "-" anywhere in it would be read as the section separator.
const courseCodeOf = (raw: string) => (raw.split(' ')[0] ?? '').toUpperCase();

// The export cuts names off at about 30 characters ("Mental Health Beyond
// the Indiv"); data/courseTitles.json has the full name where we know it.
const titles = fullTitles as Record<string, string>;
const fullTitleOf = (aliases: string[]) =>
    aliases.map((a) => titles[a]).find((t) => typeof t === 'string' && t.trim());

// "ECE2009/ECE303" -> ["ECE2009", "ECE303"]
const aliasesOf = (raw: string) => courseCodeOf(raw).split('/').filter(Boolean);

// "CSD11 MED11", "ECO3YR/ENF3YR", "For BMS3YR & BMS4YR Backlog" -> the codes
const batchCodesOf = (raw: string) =>
    (raw.toUpperCase().match(/[A-Z]+(?:-[A-Z]+)?\d+(?:YR)?/g) ?? []).map(groupCode);

// The timetable writes two programmes the long way the student groups don't:
// "BS-BUSS1YR" is the BSB1YR group, "BS-CS2YR" BSC2YR.
const GROUP_ALIAS: Record<string, string> = { 'BS-BUSS': 'BSB', 'BS-CS': 'BSC' };
const groupCode = (code: string) => code.replace(/^BS-[A-Z]+(?=\d)/, (p) => GROUP_ALIAS[p] ?? p);

// "Parul  Singh[20502328],\r\nTanvi  Deora[20501725],\r\n" -> "Parul Singh, Tanvi Deora"
function facultyOf(raw: string): string {
    const names = raw
        .replace(/\[[^\]]*\]/g, '')
        .split(/[,\r\n]+/)
        .map((n) => n.replace(/\s+/g, ' ').replace(/\s+\.$/, '').trim())
        .filter(Boolean);
    return [...new Set(names)].join(', ');
}

const DAY_SHORT: Record<string, string> = { M: 'Mon', T: 'Tue', W: 'Wed', Th: 'Thu', F: 'Fri', S: 'Sat' };

// "TTh" -> ["Tue", "Thu"], "FS" -> ["Fri", "Sat"]; anything else -> []
function daysOf(raw: string): string[] {
    if (!/^(Th|M|T|W|F|S)+$/.test(raw)) return [];
    return [...new Set(raw.match(/Th|M|T|W|F|S/g)!.map((d) => DAY_SHORT[d]))];
}

// The draft has a few AM/PM slips: "3:30 AM"–"4:00 PM", "11:00 AM"–"12:30 AM",
// "9:00 PM"–"11:00 AM", "9:00 AM"–"10:00 PM". No class starts before 8 AM, so
// an earlier time is the afternoon one; a start still after its end got PM by
// mistake; and no class runs past 6 hours, so a longer one's end did.
function fixTimes(startRaw: string, endRaw: string): [string, string] {
    if (!startRaw || !endRaw) return [clock(startRaw), clock(endRaw)];
    const daytime = (m: number) => (m < 8 * 60 ? m + 12 * 60 : m);
    let start = daytime(timeToMinutes(startRaw));
    let end = daytime(timeToMinutes(endRaw));
    if (start >= end && start >= 12 * 60) start -= 12 * 60;
    if (end - start > 6 * 60 && end - 12 * 60 > start) end -= 12 * 60;
    return [minutesToTime(start), minutesToTime(end)];
}
