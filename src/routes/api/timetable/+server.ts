import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { parseExcelFile } from '$lib/parseExcel';
import { parseTimetableJson } from '$lib/parseTimetableJson';

// The current semester: the Spring 2027 draft, straight from the ERP export.
const sheetUrl = Object.values(
    import.meta.glob('$lib/data/Spring 2027 Timetable-draft.xlsx', {
        query: '?url',
        import: 'default',
        eager: true
    })
)[0] as string | undefined;

// Last semester, still asked for with ?semester=monsoon26 by the exam page,
// whose "import my courses" matches the Monsoon end-sems against the
// Monsoon timetable. Drop it once the exam page moves to Spring 2027.
const monsoonJson = Object.values(
    import.meta.glob('$lib/data/tt.json', { query: '?raw', import: 'default', eager: true })
)[0] as string | undefined;

const noCache = { 'Cache-Control': 'no-cache, no-store, must-revalidate' };

export const GET: RequestHandler = async ({ fetch, url }) => {
    try {
        if (url.searchParams.get('semester') === 'monsoon26') {
            if (!monsoonJson) return json({ error: 'No Monsoon 2026 timetable' }, { status: 404 });
            return json({ courses: parseTimetableJson(monsoonJson) }, { headers: noCache });
        }

        if (!sheetUrl) {
            return json(
                { error: 'No timetable found in src/lib/data/ (expected the Spring 2027 xlsx)' },
                { status: 404 }
            );
        }

        const response = await fetch(sheetUrl);
        if (!response.ok) {
            throw new Error(`Failed to fetch timetable sheet: ${response.statusText}`);
        }

        return json({ courses: parseExcelFile(await response.arrayBuffer()) }, { headers: noCache });
    } catch (error) {
        console.error('Error loading timetable:', error);
        return json({ error: 'Failed to load timetable: ' + String(error) }, { status: 500 });
    }
};
