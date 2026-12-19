// src/lib/gradeCalculations.ts

import type { GradedComponent } from '$lib/grade';
import { needsBestOf, componentName, attemptLabel } from '$lib/grade';

type ScoreField = 'student' | 'classAvg';

/** Percentage scored for a single obtained/total pair. Safe against zero/empty totals. */
export function pct(obtained: number, total: number): number {
	if (!total || total <= 0) return 0;
	return (obtained / total) * 100;
}

/** Sum of weightage entered so far across a course's components. */
export function totalWeightage(components: GradedComponent[]): number {
	return components.reduce((sum, c) => sum + (Number(c.weightage) || 0), 0);
}

export interface ComponentScore {
	/** false only for the temporary "need at least 2 attempts" case. */
	valid: boolean;
	pctValue: number;
	note: string | null;
}

function iterationPct(
	it: { studentObtained: number; studentTotal: number; classAvgObtained: number; classAvgTotal: number },
	field: ScoreField
): number {
	return field === 'student'
		? pct(it.studentObtained, it.studentTotal)
		: pct(it.classAvgObtained, it.classAvgTotal);
}

/** Averages the top `bestOfCount` attempt percentages (or all of them if bestOfCount is unset). */
function averageOfBestAttempts(component: GradedComponent, field: ScoreField): number {
	const allPcts = component.iterations.map((it) => iterationPct(it, field));
	const sorted = [...allPcts].sort((a, b) => b - a);
	const count =
		component.bestOfCount && component.bestOfCount > 0 && component.bestOfCount <= sorted.length
			? component.bestOfCount
			: sorted.length;
	const top = sorted.slice(0, count);
	if (top.length === 0) return 0;
	return top.reduce((sum, v) => sum + v, 0) / top.length;
}

/**
 * Scores a single component as if every attempt were graded (ignores future flags):
 * - Best-of type with no "out of" filled in -> plain single-entry score.
 * - Otherwise -> average of the top `bestOfCount` attempt percentages.
 */
export function computeComponentScore(
	component: GradedComponent,
	field: ScoreField = 'student'
): ComponentScore {
	const isBestOf = needsBestOf(component.type);

	if (!isBestOf || !component.bestOfTotal || component.bestOfTotal < 1) {
		const it = component.iterations[0];
		if (!it) return { valid: true, pctValue: 0, note: null };
		return { valid: true, pctValue: iterationPct(it, field), note: null };
	}

	return { valid: true, pctValue: averageOfBestAttempts(component, field), note: null };
}

// ---------------------------------------------------------------------------
// Slots. A component counts its best `k` attempts, each worth weightage / k.
// A future attempt takes up one of those k slots, so it is worth the same as
// a graded one; the graded attempts fill whatever slots are left.

function slotInfo(c: GradedComponent) {
	const n = c.iterations.length;
	const bestCount = c.bestOfCount && c.bestOfCount > 0 ? c.bestOfCount : n;
	const k = Math.max(1, Math.min(bestCount, Math.max(n, 1)));
	const f = c.iterations.filter((it) => it.isFuture).length;
	const futureSlots = Math.min(f, k);
	return { k, f, futureSlots, gradedSlots: k - futureSlots };
}

/** Grade-% points earned so far by a component's non-future attempts. */
function componentPoints(c: GradedComponent, field: ScoreField): number {
	const { k, gradedSlots } = slotInfo(c);
	const w = Number(c.weightage) || 0;
	const top = c.iterations
		.filter((it) => !it.isFuture)
		.map((it) => iterationPct(it, field))
		.sort((a, b) => b - a)
		.slice(0, gradedSlots);
	return (w / k) * (top.reduce((sum, v) => sum + v, 0) / 100);
}

/** Overall weighted total % for the student, from attempts that are not in the future. */
export function studentTotalPct(components: GradedComponent[]): number {
	return components.reduce((sum, c) => sum + componentPoints(c, 'student'), 0);
}

/** Overall weighted total % for the estimated class average (relative mode only). */
export function classAvgTotalPct(components: GradedComponent[]): number {
	return components.reduce((sum, c) => sum + componentPoints(c, 'classAvg'), 0);
}

/** How much of the grade is already decided by non-future attempts. */
export function gradedSlotWeight(components: GradedComponent[]): number {
	return components.reduce((sum, c) => {
		const { k, gradedSlots } = slotInfo(c);
		return sum + ((Number(c.weightage) || 0) / k) * gradedSlots;
	}, 0);
}

export interface FutureSlot {
	/** The iteration id. */
	id: string;
	component: GradedComponent;
	/** Human label, e.g. "quiz 2" (or just the component name if it has one attempt). */
	label: string;
	/** Grade-% this attempt is worth if it's scored 100%. */
	weight: number;
}

/** One entry per future attempt, in component order. */
export function futureSlotsOf(components: GradedComponent[]): FutureSlot[] {
	return components.flatMap((c) => {
		const { k, f, futureSlots } = slotInfo(c);
		if (f === 0) return [];
		const w = Number(c.weightage) || 0;
		const each = (w * futureSlots) / (k * f);
		const name = componentName(c);
		return c.iterations
			.map((it, i) => ({ it, i }))
			.filter(({ it }) => it.isFuture)
			.map(({ it, i }) => ({
				id: it.id,
				component: c,
				label: c.iterations.length > 1 ? attemptLabel(name, i + 1) : name,
				weight: each
			}));
	});
}

// ---------------------------------------------------------------------------
// Future-attempt planner: one slider per future attempt, each the % the
// student plans to score in it. Contribution to the final grade = weight * % / 100.

export interface PlanSlider {
	id: string;
	weight: number;
	value: number;
	locked: boolean;
}

const clampPct = (v: number) => Math.min(100, Math.max(0, v));
const contribution = (s: PlanSlider) => (s.weight * s.value) / 100;

/**
 * Re-splits `pointsNeeded` (target minus current total, in grade %) across the
 * sliders that are neither locked nor `pinnedId`: they all get the same %,
 * clamped to 0..100. Locked/pinned sliders keep their value.
 */
export function rebalancePlan(
	sliders: PlanSlider[],
	pointsNeeded: number,
	pinnedId?: string
): Record<string, number> {
	const isFixed = (s: PlanSlider) => s.locked || s.id === pinnedId;
	const fixedPoints = sliders.filter(isFixed).reduce((sum, s) => sum + contribution(s), 0);
	const free = sliders.filter((s) => !isFixed(s));
	const freeWeight = free.reduce((sum, s) => sum + s.weight, 0);
	const share = freeWeight > 0 ? clampPct(((pointsNeeded - fixedPoints) / freeWeight) * 100) : 0;
	return Object.fromEntries(sliders.map((s) => [s.id, isFixed(s) ? s.value : share]));
}

/**
 * Range slider `id` can move through while the other unlocked sliders can
 * still make up the difference without leaving 0..100.
 */
export function sliderRange(
	sliders: PlanSlider[],
	pointsNeeded: number,
	id: string
): [number, number] {
	const self = sliders.find((s) => s.id === id);
	if (!self || self.weight <= 0) return [0, 100];
	const others = sliders.filter((s) => s.id !== id);
	const lockedPoints = others.filter((s) => s.locked).reduce((sum, s) => sum + contribution(s), 0);
	const freeWeight = others.filter((s) => !s.locked).reduce((sum, s) => sum + s.weight, 0);
	const rest = pointsNeeded - lockedPoints; // what self + free others must cover
	const lo = clampPct(((rest - freeWeight) / self.weight) * 100);
	const hi = clampPct((rest / self.weight) * 100);
	return lo <= hi ? [lo, hi] : [hi, hi];
}

/** Final grade if every slider's plan comes true. */
export function projectedTotal(currentTotal: number, sliders: PlanSlider[]): number {
	return currentTotal + sliders.reduce((sum, s) => sum + contribution(s), 0);
}