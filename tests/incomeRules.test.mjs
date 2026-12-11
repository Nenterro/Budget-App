// Income rules: fixed amounts off the top, percentages of the rest.
//
// Pinned to the December 2026 budgets that were first set by hand under this
// rule, so the code reproduces what the rule was agreed to mean:
//   $2,000 Nova pay (₨546,730 at the rate used) + ₨18,000 pocket money
//   − ₨28,839.20 Claude (last month's charge) − ₨16,000 charity
//   = ₨519,890.80 to split → Investments 75%, Charity 10% (+ the 16,000).

import {
  computeAllocation, planIncomeRuleWrites, isRuleManaged, normaliseIncomeRules
} from '../src/utils/incomeRules.js';

let failed = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? '  PASS' : '  FAIL'}  ${name}${cond ? '' : '  <-- ' + extra}`);
  if (!cond) failed++;
};
const near = (a, b) => Math.abs(a - b) < 0.011;

const rate = 546730 / 2000; // ₨ per $
const rates = { PKR: 1, USD: 1 / rate };
const accounts = [
  { name: 'Elevate', currency: 'USD' },
  { name: 'Askari', currency: 'PKR' },
  { name: 'Nayapay', currency: 'PKR' }
];
const categories = ['Investments', 'Charity', 'Work', 'Pocket Money', 'Food'].map(name => ({ name }));

const baseTxs = [
  { id: 'nova1', date: '2026-12-04', type: 1, amount: 1000, account: 'Elevate', category: 'Work', payee: 'Nova Content Agency' },
  { id: 'nova2', date: '2026-12-10', type: 1, amount: 1000, account: 'Elevate', category: 'Work', payee: 'Nova Content Agency' },
  { id: 'pm1', date: '2026-12-09', type: 1, amount: 18000, account: 'Askari', category: 'Pocket Money', payee: 'Baba' },
  // Not income for the split: a loan repayment and an excluded payee.
  { id: 'rep1', date: '2026-12-09', type: 1, amount: 210, account: 'Askari', category: 'Loan', payee: 'Mahtaq', isRepayment: true },
  { id: 'up1', date: '2026-12-08', type: 1, amount: 230.76, account: 'Elevate', category: 'Work', payee: 'Upwork' },
  // Last month's Claude charge, plus other Work spending that must not count.
  { id: 'claudeNov', date: '2026-11-17', type: 0, amount: -28839.2, account: 'Nayapay', category: 'Work', payee: 'Claude' },
  { id: 'elevenNov', date: '2026-11-20', type: 0, amount: -1909.36, account: 'Nayapay', category: 'Work', payee: 'Eleven Labs' },
  // Last month's income does not count this month.
  { id: 'novaNov', date: '2026-11-10', type: 1, amount: 1010, account: 'Elevate', category: 'Work', payee: 'Nova Content Agency' }
];

const rules = normaliseIncomeRules({
  enabled: true,
  startMonth: '2026-12',
  incomeCategories: ['Work', 'Pocket Money'],
  excludedPayees: ['Upwork'],
  fixed: [
    { id: 'f1', category: 'Work', kind: 'lastMonth', payee: 'Claude' },
    { id: 'f2', category: 'Charity', kind: 'amount', amount: 16000, currency: 'PKR' }
  ],
  percent: [
    { id: 'p1', category: 'Investments', percent: 75 },
    { id: 'p2', category: 'Charity', percent: 10 }
  ]
});

const env = { rules, transactions: baseTxs, accounts, baseCurrency: 'PKR', rates };

console.log('\n--- December 2026, as budgeted by hand ---');
{
  const a = computeAllocation({ ...env, month: '2026-12' });
  check('income counts Nova and pocket money only', near(a.income, 564730), a.income);
  check('Claude comes from last month\'s Claude charge only', near(a.fixedLines[0].amount, 28839.2), a.fixedLines[0].amount);
  check('pool after fixed amounts', near(a.pool, 519890.8), a.pool);
  check('Investments 75%', near(a.byCategory.Investments, 389918.1), a.byCategory.Investments);
  check('Charity 16,000 + 10%', near(a.byCategory.Charity, 67989.08), a.byCategory.Charity);
  check('Work = Claude', near(a.byCategory.Work, 28839.2), a.byCategory.Work);
  check('15% left unbudgeted', near(a.unbudgeted, 77983.62), a.unbudgeted);
}

console.log('\n--- Before any income: fixed amounts still budgeted ---');
{
  const a = computeAllocation({ ...env, transactions: baseTxs.filter(t => t.date < '2026-12-01'), month: '2026-12' });
  check('no income, no split', a.pool === 0 && a.byCategory.Investments === 0);
  check('charity and Claude are in full', near(a.byCategory.Charity, 16000) && near(a.byCategory.Work, 28839.2));
}

console.log('\n--- Planning writes ---');
let n = 0;
const newId = () => `new${++n}`;
const today = new Date('2026-12-11T12:00:00');
{
  const writes = planIncomeRuleWrites({ ...env, budgets: [], categories, today, newId });
  const by = Object.fromEntries(writes.map(w => [w.category, w]));
  check('three budgets written', writes.length === 3, writes.map(w => w.category));
  check('amounts match the allocation', near(by.Investments.amount, 389918.1) && near(by.Charity.amount, 67989.08));
  check('each carries the rules marker', writes.every(w => w.incomeRule && w.incomeRule.inputsKey && w.incomeRule.ruleKey));

  // Second pass with those records in place: nothing to do.
  const again = planIncomeRuleWrites({ ...env, budgets: writes, categories, today, newId });
  check('stable once written', again.length === 0, again.map(w => w.category));

  // A rate refresh alone does not rewrite anything.
  const moved = planIncomeRuleWrites({ ...env, rates: { PKR: 1, USD: 1 / 280 }, budgets: writes, categories, today, newId });
  check('rate changes alone write nothing', moved.length === 0);

  // A new payment does.
  const txs2 = [...baseTxs, { id: 'pm2', date: '2026-12-15', type: 1, amount: 10000, account: 'Askari', category: 'Pocket Money', payee: 'Baba' }];
  const grown = planIncomeRuleWrites({ ...env, transactions: txs2, budgets: writes, categories, today, newId });
  const g = Object.fromEntries(grown.map(w => [w.category, w]));
  check('new income rewrites the split categories', near(g.Investments.amount, 389918.1 + 7500) && near(g.Charity.amount, 67989.08 + 1000));
  check('records keep their ids', g.Investments.id === by.Investments.id);

  // A hand override is left alone.
  const manual = writes.map(w => (w.category === 'Investments' ? { ...w, amount: 1, incomeRule: { manual: true } } : w));
  const afterManual = planIncomeRuleWrites({ ...env, transactions: txs2, budgets: manual, categories, today, newId });
  check('manual override is not touched', !afterManual.some(w => w.category === 'Investments'));

  // A record set by hand before the rules existed is taken over.
  const legacy = [{ id: 'old', category: 'Investments', month: '2026-12', amount: 5, rollover: true }];
  const taken = planIncomeRuleWrites({ ...env, budgets: legacy, categories, today, newId });
  const t = taken.find(w => w.category === 'Investments');
  check('unmarked record in a managed month is taken over', t && t.id === 'old' && near(t.amount, 389918.1));
}

console.log('\n--- Past months and rule edits ---');
{
  const decWrites = planIncomeRuleWrites({ ...env, budgets: [], categories, today, newId });
  const jan = new Date('2027-01-05T12:00:00');
  const edited = normaliseIncomeRules({ ...rules, percent: [{ id: 'p1', category: 'Investments', percent: 50 }] });
  const writes = planIncomeRuleWrites({ ...env, rules: edited, budgets: decWrites, categories, today: jan, newId });
  check('editing rules leaves last month alone', !writes.some(w => w.month === '2026-12'), writes.map(w => w.month));
  check('and budgets the new month', writes.some(w => w.month === '2027-01'));

  const late = [...baseTxs, { id: 'late', date: '2026-12-31', type: 1, amount: 1000, account: 'Askari', category: 'Pocket Money', payee: 'Baba' }];
  const lateWrites = planIncomeRuleWrites({ ...env, transactions: late, budgets: decWrites, categories, today: jan, newId });
  check('income dated last month still updates last month', lateWrites.some(w => w.month === '2026-12' && w.category === 'Investments'));
}

console.log('\n--- Safety ---');
{
  const off = planIncomeRuleWrites({ ...env, rules: { ...rules, enabled: false }, budgets: [], categories, today, newId });
  check('disabled rules write nothing', off.length === 0);
  const noRate = planIncomeRuleWrites({ ...env, rates: { PKR: 1 }, budgets: [], categories, today, newId });
  check('no dollar rate, no write', noRate.length === 0);
  check('managed category is reported as managed', isRuleManaged(rules, 'Investments', '2026-12'));
  check('months before the start are not', !isRuleManaged(rules, 'Investments', '2026-11'));
  check('unruled category is not', !isRuleManaged(rules, 'Food', '2026-12'));
  const halfMade = normaliseIncomeRules({ ...rules, percent: [...rules.percent, { id: 'p3', category: '', percent: 5 }] });
  check('a row with no category yet is kept but ignored', halfMade.percent.length === 3
    && near(computeAllocation({ ...env, rules: halfMade, month: '2026-12' }).byCategory.Investments, 389918.1));
}

if (failed) {
  console.error(`\n${failed} income rule check(s) failed.`);
  process.exit(1);
}
console.log('\nAll income rule checks passed.');
