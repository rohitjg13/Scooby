// Run: node scripts/gradePlanner.check.ts
import assert from 'node:assert';
import { createEmptyComponent, createEmptyIteration } from '../src/lib/grade.ts';
import type { GradedComponent } from '../src/lib/grade.ts';
import {
	futureSlotsOf, gradedSlotWeight, projectedTotal, rebalancePlan, sliderRange, studentTotalPct
} from '../src/lib/gradeCalculations.ts';

const near = (a: number, b: number, msg?: string) =>
	assert.ok(Math.abs(a - b) < 1e-5, `${msg ?? ''} expected ${b}, got ${a}`);

// marks in %, null = future; attempt ids are "<id>0", "<id>1", ...
function comp(id: string, weightage: number, best: number, marks: (number | null)[]): GradedComponent {
	return {
		...createEmptyComponent(id),
		weightage,
		bestOfCount: best,
		bestOfTotal: marks.length,
		iterations: marks.map((m, i) => ({
			...createEmptyIteration(`${id}${i}`, m === null),
			studentObtained: m ?? 0
		}))
	};
}
const slider = (id: string, value = 0, locked = false) => ({ id, value, locked });

// best 1 of 2, 90 done: the future quiz only matters above 90
const one = [comp('q', 20, 1, [90, null])];
near(studentTotalPct(one), 18, 'a future attempt must not hide a finished mark');
for (const [plan, want] of [[0, 18], [40, 18], [90, 18], [95, 19], [100, 20]])
	near(projectedTotal(one, { q1: plan }), want, `best 1 of 2 at ${plan}%`);
near(gradedSlotWeight(one), 20);
near(rebalancePlan(one, [slider('q1')], 18).q1, 0, 'target already reached');
near(rebalancePlan(one, [slider('q1')], 19).q1, 95);
near(rebalancePlan(one, [slider('q1')], 50).q1, 100, 'unreachable');

// best 2 of 3: the future quiz competes with the lower counted mark
const two = [comp('q', 20, 2, [90, 80, null])];
near(studentTotalPct(two), 17);
near(projectedTotal(two, { q2: 50 }), 17);
near(projectedTotal(two, { q2: 95 }), 18.5);

// places still open: two future attempts, one can be dropped
const open = [comp('q', 20, 2, [90, null, null])];
near(studentTotalPct(open), 9);
near(projectedTotal(open, { q1: 60, q2: 30 }), 15);
assert.deepEqual(futureSlotsOf(open).map((s) => s.weight), [10, 10]);

// no best-of: plain weighted sum, sliders trade off against each other
const plain = [comp('m', 40, 1, [50]), comp('a', 20, 1, [null]), comp('e', 40, 1, [null])];
near(studentTotalPct(plain), 20);
near(rebalancePlan(plain, [slider('a0'), slider('e0')], 50).e0, 50);
near(rebalancePlan(plain, [slider('a0', 100), slider('e0')], 50, 'a0').e0, 25);
near(rebalancePlan(plain, [slider('a0', 100, true), slider('e0')], 50).e0, 25, 'locked slider');
const [lo, hi] = sliderRange(plain, [slider('a0', 50), slider('e0', 50)], 50, 'e0');
near(lo, 25);
near(hi, 75);

// a quiz and an exam together: below 90 the quiz slider moves without shifting the exam
const mix = [...one, comp('e', 50, 1, [null])];
near(rebalancePlan(mix, [slider('q1', 80), slider('e0')], 43, 'q1').e0, 50);
near(rebalancePlan(mix, [slider('q1', 100), slider('e0')], 43, 'q1').e0, 46);
near(sliderRange(mix, [slider('q1'), slider('e0')], 43, 'q1')[1], 100);

console.log('gradePlanner.check: ok');
