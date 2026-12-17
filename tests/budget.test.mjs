// Ready to Assign and budgets with roll over off.
//
// Ready to Assign used to read every category at a far-future month. A budget
// with roll over off resets at the end of each month, so by then it read as 0
// and its money was never taken out of Ready to Assign: a ₨28,839.20 Work
// budget for December 2026 left Ready to Assign that much too high.

import { calculateBudgets, calculateReadyToAssign } from '../src/utils/budget.js';

let failed = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? '  PASS' : '  FAIL'}  ${name}${cond ? '' : '  <-- ' + extra}`);
  if (!cond) failed++;
};
const near = (a, b) => Math.abs(a - b) < 0.011;

const rates = { PKR: 1 };
const accounts = [{ name: 'Askari', currency: 'PKR', initialBalance: 0 }];
const categories = ['Investments', 'Charity', 'Work', 'Food'].map(name => ({ name }));
const income = [{ id: 'in1', date: '2026-12-01', type: 1, amount: 181270.96, account: 'Askari', category: 'Pocket Money' }];
const decBudgets = [
  { category: 'Investments', month: '2026-12', amount: 14370.90, rollover: true },
  { category: 'Charity', month: '2026-12', amount: 61962.08, rollover: true },
  { category: 'Work', month: '2026-12', amount: 28839.20, rollover: false }
];
const rta = (txs, budgets, month) => calculateReadyToAssign(txs, accounts, categories, budgets, rates, 'PKR', month);

// 1. The case that was wrong: an unspent roll-over-off budget this month.
check('roll-over-off budget is taken out this month',
  near(rta(income, decBudgets, '2026-12'), 76098.78), rta(income, decBudgets, '2026-12'));

// 2. Once its month is over, the leftover comes back to Ready to Assign.
check('leftover returns once the month ends',
  near(rta(income, decBudgets, '2027-01'), 104937.98), rta(income, decBudgets, '2027-01'));

// 3. Partly spent: only what's left of it is held.
const spent = [...income, { id: 'c1', date: '2026-12-17', type: 0, amount: -10000, account: 'Askari', category: 'Work' }];
check('only the unspent part is held',
  near(rta(spent, decBudgets, '2026-12'), 171270.96 - 14370.90 - 61962.08 - 18839.20), rta(spent, decBudgets, '2026-12'));

// 4. Overspent: nothing is held, and the overspend isn't carried into next month's budget.
const over = [...income, { id: 'c2', date: '2026-12-17', type: 0, amount: -30000, account: 'Askari', category: 'Work' }];
const withJan = [...decBudgets, { category: 'Work', month: '2027-01', amount: 28839.20, rollover: false }];
check('an overspend does not eat into next month',
  near(rta(over, withJan, '2026-12'), 151270.96 - 14370.90 - 61962.08 - 28839.20), rta(over, withJan, '2026-12'));

// 5. A roll-over-off budget already set for a future month is held too.
check('future-month roll-over-off budget is held',
  near(rta(income, withJan, '2026-12'), 76098.78 - 28839.20), rta(income, withJan, '2026-12'));

// 6. Roll-over budgets behave as before: held until spent, across months.
const rollOnly = decBudgets.map(b => ({ ...b, rollover: true }));
check('roll-over budgets unchanged, this month', near(rta(income, rollOnly, '2026-12'), 76098.78));
check('roll-over budgets unchanged, later month', near(rta(income, rollOnly, '2027-03'), 76098.78));

// 7. The month view is unchanged: a roll-over-off budget starts fresh next month.
const jan = calculateBudgets(income, accounts, categories, decBudgets, rates, 'PKR', '2027-01');
const dec = calculateBudgets(income, accounts, categories, decBudgets, rates, 'PKR', '2026-12');
check('month view: Work shows its budget in December', near(dec.categories.find(c => c.name === 'Work').available, 28839.20));
check('month view: Work starts at 0 in January', jan.categories.find(c => c.name === 'Work').available === 0);

if (failed) {
  console.error(`\n${failed} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll budget checks passed.');
