// Records which Course Outline PDF belongs to which course, so the planner's
// course popup can link to it on SharePoint.
//
//   src/lib/data/course-outlines.json   <- course code -> file name(s), per term
//
// The PDFs stay in SharePoint (nothing is copied into the repo). This script
// only needs a local copy of the term's folder to read each form's course code:
// download e.g. "Monsoon 2026 PDFs" from SharePoint, or use your synced copy.
//
//   npm run gen:outlines -- "<local folder of PDFs>"
//   npm run gen:outlines -- "<folder>" --term "Spring 2027" --sharepoint-folder "Spring 2027 PDFs"
//
// --term              only needed if the folder name has no "Monsoon 2026"-style term in it
// --sharepoint-folder the folder's name in SharePoint, if it differs from the local one
//
// Each run rebuilds that one term and leaves the other terms alone.
// Re-run it when outlines are added, renamed or removed in SharePoint.
// Needs Node 22.6+.

import { createHash } from "node:crypto";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
	codesFromFilename, codesFromFormLines, termFromText, termSortKey,
} from "../src/lib/courseOutlines.ts";

// Where the PDFs live. Take these from the link you get when you open the folder
// in SharePoint (the part before "?", the viewid=, and the id= folder path).
const SHAREPOINT = {
	listUrl: "https://snuncr.sharepoint.com/sites/CourseManagement/Shared%20Documents/Forms/AllItems.aspx",
	viewId: "5f8b6019-4eef-4cab-a0ef-fc7ebd57c9f4",
	parentFolder: "/sites/CourseManagement/Shared Documents/Current Course Outline",
};

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST = path.join(ROOT, "src/lib/data/course-outlines.json");

const args = process.argv.slice(2);
const flag = (name) => {
	const i = args.indexOf(name);
	return i >= 0 ? { value: args[i + 1], index: i + 1 } : { value: undefined, index: -1 };
};
const termFlag = flag("--term");
const spFlag = flag("--sharepoint-folder");
const dir = args.find((a, i) => !a.startsWith("--") && i !== termFlag.index && i !== spFlag.index);
if (!dir) {
	console.error('usage: npm run gen:outlines -- "<local folder of PDFs>" [--term "Monsoon 2026"] [--sharepoint-folder "Monsoon 2026 PDFs"]');
	process.exit(1);
}

const localName = path.basename(path.resolve(dir));
const term = termFromText(termFlag.value ?? localName);
if (!term) {
	console.error('Could not tell which term this is from the folder name. Add --term "Monsoon 2026".');
	process.exit(1);
}
const spFolderName = spFlag.value ?? localName;

async function findPdfs(d) {
	const out = [];
	for (const name of await readdir(d)) {
		if (name.startsWith("~$") || name.startsWith(".")) continue; // Office lock files, hidden files
		const p = path.join(d, name);
		if ((await stat(p)).isDirectory()) out.push(...(await findPdfs(p)));
		else if (/\.pdf$/i.test(name)) out.push(p);
	}
	return out;
}

// First page only: the form's COURSE CODE and SEMESTER rows are at the top.
async function firstPageLines(buf) {
	const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
	const doc = await getDocument({ data: new Uint8Array(buf), verbosity: 0 }).promise;
	const content = await (await doc.getPage(1)).getTextContent();
	const items = content.items
		.filter((i) => typeof i.str === "string")
		.map((i) => ({ s: i.str, x: i.transform[4], y: i.transform[5] }))
		.sort((a, b) => b.y - a.y || a.x - b.x);
	const rows = [];
	for (const it of items) {
		const row = rows.find((r) => Math.abs(r.y - it.y) <= 3);
		row ? row.items.push(it) : rows.push({ y: it.y, items: [it] });
	}
	return rows
		.sort((a, b) => b.y - a.y)
		.map((r) => r.items.sort((a, b) => a.x - b.x).map((i) => i.s).join(" ").replace(/\s+/g, " ").trim())
		.filter(Boolean);
}

// "AMP1001_Monsoon_2026 (1).pdf" is what a browser makes of a second download;
// SharePoint won't have a file by that name, so such names are the last choice.
const looksLikeCopy = (name) => /\(\d+\)\.pdf$|[\s_-]copy\b/i.test(name);

const warnings = [];
const skipped = [];
const found = []; // { name, codes, hash }

const files = (await findPdfs(dir)).sort(
	(a, b) =>
		Number(looksLikeCopy(path.basename(a))) - Number(looksLikeCopy(path.basename(b))) ||
		path.basename(a).localeCompare(path.basename(b), undefined, { numeric: true }),
);

for (const src of files) {
	const name = path.basename(src);
	const buf = await readFile(src);
	if (buf.subarray(0, 5).toString("latin1") !== "%PDF-") {
		skipped.push(`${name}: not a real PDF (bad header)`);
		continue;
	}

	// The form's own COURSE CODE is the most reliable; the file name is the fallback.
	let formCodes = [];
	try {
		const lines = await firstPageLines(buf);
		formCodes = codesFromFormLines(lines);
		const sem = lines.map((l) => l.match(/SEMESTER\*?\s+(.+?)(?:\s+(?:COMPONENT|SCHOOL)|$)/i)?.[1]).find(Boolean);
		const semTerm = sem && termFromText(sem);
		if (semTerm && semTerm.slug !== term.slug) {
			warnings.push(`${name}: form says ${semTerm.label}, but you are importing ${term.label}`);
		}
	} catch (e) {
		warnings.push(`${name}: could not read the form text (${e.message}); using the file name`);
	}
	const nameCodes = codesFromFilename(name);
	const codes = formCodes.length ? formCodes : nameCodes;
	if (!codes.length) {
		skipped.push(`${name}: no course code in the form or the file name`);
		continue;
	}
	if (formCodes.length && nameCodes.length && !nameCodes.some((c) => formCodes.includes(c))) {
		warnings.push(`${name}: file name says ${nameCodes.join("/")} but the form says ${formCodes.join("/")} (used the form)`);
	}
	found.push({ name, codes, hash: createHash("sha1").update(buf).digest("hex") });
}

const courses = {};
const seen = new Map(); // course code -> hashes already linked
for (const f of found) {
	if (f.codes.some((c) => seen.get(c)?.has(f.hash))) {
		warnings.push(`${f.name}: same content as an outline already linked for ${f.codes.join("/")} (skipped)`);
		continue;
	}
	if (looksLikeCopy(f.name)) {
		warnings.push(`${f.name}: looks like a duplicate download; check this exact file name exists in SharePoint`);
	}
	for (const c of f.codes) {
		(courses[c] ??= []).push(f.name);
		if (!seen.has(c)) seen.set(c, new Set());
		seen.get(c).add(f.hash);
	}
}
for (const [code, names] of Object.entries(courses)) {
	if (names.length > 1) warnings.push(`${code} has ${names.length} different outlines (${names.join(", ")}); check they are not duplicates`);
}
const sortedCourses = Object.fromEntries(Object.entries(courses).sort(([a], [b]) => a.localeCompare(b)));

// Merge into the manifest, replacing only this term.
let manifest = { terms: {} };
try {
	manifest = JSON.parse(await readFile(MANIFEST, "utf8"));
} catch {}
manifest.terms[term.slug] = {
	label: term.label,
	listUrl: SHAREPOINT.listUrl,
	viewId: SHAREPOINT.viewId,
	folder: `${SHAREPOINT.parentFolder}/${spFolderName}`,
	courses: sortedCourses,
};
manifest.terms = Object.fromEntries(
	Object.entries(manifest.terms).sort(([, a], [, b]) => termSortKey(a.label) - termSortKey(b.label)),
);
await writeFile(MANIFEST, JSON.stringify(manifest, null, 1) + "\n");

console.log(`${term.label}: ${files.length} PDFs read -> ${Object.keys(sortedCourses).length} course codes linked`);
console.log(`SharePoint folder: ${manifest.terms[term.slug].folder}`);
if (skipped.length) {
	console.log(`\nSkipped ${skipped.length} (no button for these):`);
	for (const s of skipped) console.log("  - " + s);
}
if (warnings.length) {
	console.log(`\n${warnings.length} to look at:`);
	for (const w of warnings) console.log("  - " + w);
}
