// Runnable self-check for the course outline helpers. No framework.
//   node scripts/courseOutlines.check.ts   (add --experimental-strip-types on Node < 22.18)
import assert from "node:assert";
import {
	codesFromFilename, codesFromFormLines, lookupOutlines, sharePointFileUrl, termFromText, termSortKey,
	type OutlineManifest,
} from "../src/lib/courseOutlines.ts";

// file names: the term words must not be read as a code
assert.deepEqual(codesFromFilename("AMP1001_Monsoon_2026.pdf"), ["AMP1001"]);
assert.deepEqual(codesFromFilename("amp1001 (1).PDF"), ["AMP1001"]);
assert.deepEqual(codesFromFilename("ART202_AMP1001_Monsoon_2026.pdf"), ["ART202", "AMP1001"]);
assert.deepEqual(codesFromFilename("Final outline.pdf"), []);
assert.deepEqual(codesFromFilename("Monsoon 2026.pdf"), []);

// the form's own COURSE CODE row (as pdfjs yields it)
assert.deepEqual(codesFromFormLines(["COURSE OUTLINE FORM", "COURSE CODE* AMP1001 COURSE TITLE* Critical Art History:An Intro."]), ["AMP1001"]);
assert.deepEqual(codesFromFormLines(["COURSE CODE* ART202/AMP1001 COURSE TITLE* X"]), ["ART202", "AMP1001"]);
assert.deepEqual(codesFromFormLines(["COURSE CODE* COURSE TITLE* X"]), [], "blank code field");
assert.deepEqual(codesFromFormLines(["nothing here"]), []);

// terms
assert.deepEqual(termFromText("Monsoon 2026 PDFs"), { slug: "monsoon-2026", label: "Monsoon 2026" });
assert.deepEqual(termFromText("SEMESTER* Monsoon 2026"), { slug: "monsoon-2026", label: "Monsoon 2026" });
assert.deepEqual(termFromText("spring_2027"), { slug: "spring-2027", label: "Spring 2027" });
assert.equal(termFromText("outlines"), null);
assert.ok(termSortKey("Spring 2027") > termSortKey("Monsoon 2026"));
assert.ok(termSortKey("Monsoon 2026") > termSortKey("Spring 2026"));

// links: identical to the ones SharePoint's "Copy link" produced for three real PDFs
const monsoon = {
	label: "Monsoon 2026",
	listUrl: "https://snuncr.sharepoint.com/sites/CourseManagement/Shared%20Documents/Forms/AllItems.aspx",
	viewId: "5f8b6019-4eef-4cab-a0ef-fc7ebd57c9f4",
	folder: "/sites/CourseManagement/Shared Documents/Current Course Outline/Monsoon 2026 PDFs",
};
const real = (f: string) =>
	"https://snuncr.sharepoint.com/sites/CourseManagement/Shared%20Documents/Forms/AllItems.aspx?viewid=5f8b6019%2D4eef%2D4cab%2Da0ef%2Dfc7ebd57c9f4&as=json&id=%2Fsites%2FCourseManagement%2FShared%20Documents%2FCurrent%20Course%20Outline%2FMonsoon%202026%20PDFs%2F" +
	f + "&parent=%2Fsites%2FCourseManagement%2FShared%20Documents%2FCurrent%20Course%20Outline%2FMonsoon%202026%20PDFs";
assert.equal(sharePointFileUrl(monsoon, "AMP1005_Monsoon_2026.pdf"), real("AMP1005%5FMonsoon%5F2026%2Epdf"));
assert.equal(sharePointFileUrl(monsoon, "CHY311_Monsoon_2026.pdf"), real("CHY311%5FMonsoon%5F2026%2Epdf"));
assert.equal(sharePointFileUrl(monsoon, "ECE303_Monsoon_2026.pdf"), real("ECE303%5FMonsoon%5F2026%2Epdf"));
assert.ok(sharePointFileUrl(monsoon, "A&B #1 (copy).pdf").includes("A%26B%20%231%20%28copy%29%2Epdf"), "odd characters are escaped");

// lookup: newest term wins, cross-listed codes, section suffixes, several files
const m: OutlineManifest = {
	terms: {
		"monsoon-2026": { ...monsoon, courses: { AMP1001: ["AMP1001_Monsoon_2026.pdf"], BIO1001: ["BIO1001_Monsoon_2026.pdf"] } },
		"spring-2027": { ...monsoon, label: "Spring 2027", folder: monsoon.folder.replace("Monsoon 2026", "Spring 2027"), courses: { AMP1001: ["AMP1001_Spring_2027.pdf", "AMP1001_lab.pdf"] } },
	},
};
const amp = lookupOutlines(m, "AMP1001-LEC1");
assert.deepEqual(amp.map((l) => l.label), ["Outline 1", "Outline 2"]);
assert.ok(amp.every((l) => l.term === "Spring 2027" && l.href.includes("Spring%202027%20PDFs")), "newest term wins");
assert.deepEqual(lookupOutlines(m, "ART202/AMP1001-LEC1").map((l) => l.term), ["Spring 2027", "Spring 2027"], "cross-listed code resolves via either part");
const bio = lookupOutlines(m, "bio1001-lab2");
assert.deepEqual(bio.map((l) => [l.label, l.term]), [["Course outline", "Monsoon 2026"]], "falls back to the term that has it");
assert.equal(bio[0].href, sharePointFileUrl(monsoon, "BIO1001_Monsoon_2026.pdf"));
assert.equal(lookupOutlines(m, "ART202-LEC1")[0]?.term, "Spring 2027", "outline filed under the course's other code");
assert.deepEqual(lookupOutlines(m, "ZZZ999"), []);
assert.deepEqual(lookupOutlines({ terms: {} }, "AMP1001"), []);

console.log("courseOutlines.check: ok");
