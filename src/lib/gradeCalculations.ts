// src/lib/gradeCalculations.ts

import type { GradedComponent } from './grade.ts';
import { needsBestOf, componentName, attemptLabel } from './grade.ts';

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
// A component counts its best `k` attempts, each worth weightage / k. A future
// attempt competes for those k places with its planned %, so it only adds
// points when it beats a mark that would otherwise count.

/** Planned % per future attempt, by iteration id. Missing means 0. */
export type Plan = Record<string, number>;

function bestCountOf(c: GradedComponent): number {
	const n = Math.max(c.iterations.length, 1);
	const count = c.bestOfCount && c.bestOfCount > 0 ? c.bestOfCount : n;
	return Math.min(count, n);
}

function totalPct(components: GradedComponent[], field: ScoreField, plan: Plan): number {
	return components.reduce((sum, c) => {
		const k = bestCountOf(c);
		const best = c.iterations
			.map((it) => (it.isFuture ? (plan[it.id] ?? 0) : iterationPct(it, field)))
			.sort((a, b) => b - a)
			.slice(0, k);
		const points = best.reduce((s, v) => s + v, 0) / 100;
		return sum + ((Number(c.weightage) || 0) / k) * points;
	}, 0);
}

/** Overall weighted total % for the student, from attempts that are not in the future. */
export function studentTotalPct(components: GradedComponent[]): number {
	return totalPct(components, 'student', {});
}

/** Overall weighted total % for the estimated class average (relative mode only). */
export function classAvgTotalPct(components: GradedComponent[]): number {
	return totalPct(components, 'classAvg', {});
}

/** Final grade if every future attempt goes as planned. */
export function projectedTotal(components: GradedComponent[], plan: Plan): number {
	return totalPct(components, 'student', plan);
}

/** How much of the grade the marks so far are out of. */
export function gradedSlotWeight(components: GradedComponent[]): number {
	return components.reduce((sum, c) => {
		const k = bestCountOf(c);
		const graded = c.iterations.filter((it) => !it.isFuture).length;
		return sum + ((Number(c.weightage) || 0) / k) * Math.min(k, graded);
	}, 0);
}

export interface FutureSlot {
	/** The iteration id. */
	id: string;
	/** Human label, e.g. "quiz 2" (or just the component name if it has one attempt). */
	label: string;
	/** Grade-% this attempt is worth if it counts and is scored 100%. */
	weight: number;
}

/** One entry per future attempt, in component order. */
export function futureSlotsOf(components: GradedComponent[]): FutureSlot[] {
	return components.flatMap((c) =>
		c.iterations.flatMap((it, i) =>
			it.isFuture
				? [
						{
							id: it.id,
							label:
								c.iterations.length > 1
									? attemptLabel(componentName(c), i + 1)
									: componentName(c),
							weight: (Number(c.weightage) || 0) / bestCountOf(c)
						}
					]
				: []
		)
	);
}

// ---------------------------------------------------------------------------
// Future-attempt planner: one slider per future attempt, each the % the
// student plans to score in it. "Best of" makes the total a curve with flat
// parts rather than a plain sum, but it never goes down as a slider goes up,
// so the values that hit a target can be found by halving the range.

export interface PlanSlider {
	id: string;
	value: number;
	locked: boolean;
}

const EPS = 1e-9;

/** Lowest % from 0 to 100 where `reached` holds (it must stay true above that), or 100. */
function lowestPct(reached: (pct: number) => boolean): number {
	if (reached(0)) return 0;
	let lo = 0;
	let hi = 100;
	for (let i = 0; i < 40; i++) {
		const mid = (lo + hi) / 2;
		if (reached(mid)) hi = mid;
		else lo = mid;
	}
	return hi;
}

/** The plan with every slider that isn't locked or `pinnedId` set to `share`. */
function withShare(sliders: PlanSlider[], share: number, pinnedId?: string): Plan {
	return Object.fromEntries(
		sliders.map((s) => [s.id, s.locked || s.id === pinnedId ? s.value : share])
	);
}

/**
 * Sets the sliders that are neither locked nor `pinnedId` to the lowest shared
 * % that reaches `target` (100 if it can't be reached). The rest keep their value.
 */
export function rebalancePlan(
	components: GradedComponent[],
	sliders: PlanSlider[],
	target: number,
	pinnedId?: string
): Plan {
	const share = lowestPct(
		(p) => projectedTotal(components, withShare(sliders, p, pinnedId)) >= target - EPS
	);
	return withShare(sliders, share, pinnedId);
}

/**
 * Range slider `id` can move through while the other unlocked sliders can
 * still land the total on `target` without leaving 0..100.
 */
export function sliderRange(
	components: GradedComponent[],
	sliders: PlanSlider[],
	target: number,
	id: string
): [number, number] {
	const total = (value: number, others: number) =>
		projectedTotal(components, { ...withShare(sliders, others, id), [id]: value });
	const lo = lowestPct((v) => total(v, 100) >= target - EPS);
	const hi = lowestPct((v) => total(v, 0) > target + EPS);
	return lo <= hi ? [lo, hi] : [hi, hi];
}
