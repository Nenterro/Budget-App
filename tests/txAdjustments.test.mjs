// Reporting view of transactions (getEffectiveReportingItems).
//
// Charts, stats, budgets and dashboard widgets all read transactions through
// this, so a split purchase has to come out as its parts, under each part's
// own category, payee and account, or every one of them shows "Split".

import { getEffectiveReportingItems } from '../src/utils/txAdjustments.js';

let failed = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? '  PASS' : '  FAIL'}  ${name}${cond ? '' : '  <-- ' + extra}`);
  if (!cond) failed++;
};

console.log('\n--- Split transactions report as their parts ---');
{
  const tx = {
    id: 't1', type: 0, amount: -1500, category: 'Split', payee: 'Split', account: 'Cash',
    date: '2026-12-01',
    splits: [
      { id: 's1', amount: -1000, category: 'Groceries', payee: 'Imtiaz', account: 'Cash' },
      { id: 's2', amount: -500, category: 'Household', payee: 'Imtiaz', account: 'Card' }
    ]
  };
  const items = getEffectiveReportingItems([tx]);
  check('one item per split', items.length === 2, JSON.stringify(items));
  check('no "Split" category left', items.every(i => i.category !== 'Split'), JSON.stringify(items));
  check('categories from the splits', items.map(i => i.category).join() === 'Groceries,Household');
  check('amounts from the splits, expense stays negative', items.map(i => i.amount).join() === '-1000,-500');
  check('account from the split', items[1].account === 'Card');
  check('parts sum to the total', items.reduce((s, i) => s + i.amount, 0) === -1500);
  check('items are not split again', items.every(i => i.splits.length === 0));
  check('ids are unique', new Set(items.map(i => i.id)).size === 2);
}

console.log('\n--- Sign follows the parent, whatever the split stored ---');
{
  const income = {
    id: 't2', type: 1, amount: 300, category: 'Split', payee: 'Split', account: 'Bank', date: '2026-12-01',
    splits: [{ id: 'a', amount: 200, category: 'Salary' }, { id: 'b', amount: -100, category: 'Bonus' }]
  };
  const items = getEffectiveReportingItems([income]);
  check('income splits stay positive', items.every(i => i.amount > 0), JSON.stringify(items));
  check('missing split account falls back to the parent', items[0].account === 'Bank');
}

console.log('\n--- Plain transactions are untouched ---');
{
  const plain = { id: 'p', type: 0, amount: -50, category: 'Food', payee: 'Cafe', splits: [] };
  const items = getEffectiveReportingItems([plain]);
  check('passed through as is', items.length === 1 && items[0] === plain);
}

if (failed) {
  console.log(`\n${failed} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll reporting checks passed.');
