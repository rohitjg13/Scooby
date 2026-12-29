// Course outline PDFs: one Course Outline Form per course, per term.
//
// The PDFs live in the Course Management SharePoint folder (open to all
// students, behind the SNU login). Nothing is copied into this repo:
// scripts/generate-course-outlines.mjs records which file belongs to which
// course in src/lib/data/course-outlines.json (the OutlineManifest below), and
// the planner's course popup links to the SharePoint viewer page for the file.
// Everything here is pure, so scripts/courseOutlines.check.ts can test it.

export interface OutlineTerm {
    label: string;  // "Monsoon 2026"
    listUrl: string; // the document library's viewer page (.../Shared%20Documents/Forms/AllItems.aspx)
    viewId: string;  // the library view the folder is normally opened in
    folder: string;  // server-relative folder path holding this term's PDFs
    courses: Record<string, string[]>; // base course code -> PDF file name(s) in that folder
}
export interface OutlineManifest {
    terms: Record<string, OutlineTerm>; // by slug, e.g. "monsoon-2026"
}
export interface OutlineLink {
    href: string;
    term: string;  // "Monsoon 2026"
    label: string; // "Course outline", or "Outline 1" / "Outline 2" when a course has several
}

// SharePoint percent-encodes everything but letters and digits in these links
// (including "_", "." and "-"). It decodes any valid encoding, but matching its
// own keeps the links identical to the ones SharePoint's "Copy link" gives.
const spEncode = (s: string) =>
    encodeURIComponent(s).replace(/[!'()*~_.-]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

// The same link SharePoint gives for the file: the library viewer, opened on the file.
export function sharePointFileUrl(term: Pick<OutlineTerm, 'listUrl' | 'viewId' | 'folder'>, file: string): string {
    return (
        `${term.listUrl}?viewid=${spEncode(term.viewId)}&as=json` +
        `&id=${spEncode(`${term.folder}/${file}`)}&parent=${spEncode(term.folder)}`
    );
}

const CODE = /(?<![A-Z])([A-Z]{2,4})[\s_-]?(\d{3,4})(?!\d)/g;

const unique = (xs: string[]) => [...new Set(xs)];
const codesIn = (text: string) => unique([...text.toUpperCase().matchAll(CODE)].map((m) => m[1] + m[2]));

// "AMP1001_Monsoon_2026.pdf" -> ["AMP1001"]. "MONSOON_2026" must not read as a code.
export function codesFromFilename(name: string): string[] {
    return codesIn(name.replace(/\.pdf$/i, ''));
}

// The form's first row reads "COURSE CODE* AMP1001 COURSE TITLE* ...". A
// cross-listed course can carry two codes there ("ART202/AMP1001").
export function codesFromFormLines(lines: string[]): string[] {
    for (const line of lines) {
        const m = line.match(/COURSE CODE\*?\s+(.+?)\s+COURSE TITLE/i);
        if (m) return codesIn(m[1]);
    }
    return [];
}

// "SEMESTER* Monsoon 2026" on the form, or a folder name like "Monsoon 2026 PDFs".
export function termFromText(text: string): { slug: string; label: string } | null {
    const m = text.match(/(?<![a-z])(spring|summer|monsoon|fall|autumn|winter)(?![a-z])\D{0,3}(20\d\d)(?!\d)/i);
    if (!m) return null;
    const season = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
    return { slug: `${season}-${m[2]}`.toLowerCase(), label: `${season} ${m[2]}` };
}

// Orders terms chronologically so the newest outline wins: Spring < Summer < Monsoon < Winter.
export function termSortKey(label: string): number {
    const t = termFromText(label);
    if (!t) return 0;
    const year = Number(t.label.slice(-4));
    const rank = { spring: 1, summer: 2, monsoon: 3, fall: 3, autumn: 3, winter: 4 }[t.slug.split('-')[0]] ?? 0;
    return year * 10 + rank;
}

// Courses whose outline is filed under their other code. Each pair was one
// cross-listed course in a published timetable ("ART202/AMP1001"), but Spring
// 2027 lists it, or some of its sections, under the first code alone.
const FILED_UNDER: Record<string, string> = {
    ART202: 'AMP1001',
    COM191: 'AMP2004',
    COM197: 'AMP2006',
    CCC2202: 'CCC419',
    CCC2205: 'CCC844',
    ECE2009: 'ECE303',
};

// A timetable code is "AMP1001-LEC1", or "ART202/AMP1001-LEC1" when cross-listed.
// Returns the newest term's outlines for the course, filed under either name.
export function lookupOutlines(manifest: OutlineManifest, courseCode: string): OutlineLink[] {
    const parts = courseCode.split('-')[0].split('/').map((p) => p.trim().toUpperCase());
    const terms = Object.values(manifest.terms).sort((a, b) => termSortKey(b.label) - termSortKey(a.label));
    for (const term of terms) {
        const files = unique(parts.flatMap((p) => term.courses[p] ?? term.courses[FILED_UNDER[p]] ?? []));
        if (!files.length) continue;
        return files.map((file, i) => ({
            href: sharePointFileUrl(term, file),
            term: term.label,
            label: files.length > 1 ? `Outline ${i + 1}` : 'Course outline'
        }));
    }
    return [];
}
