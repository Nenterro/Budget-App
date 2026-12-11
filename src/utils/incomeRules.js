// Income rules: budgets that set themselves as income arrives.
//
// Each month the rules turn that month's income into budget assignments:
//
//   1. Fixed rules come off the top. Each one budgets a category either a set
//      amount (in any currency) or "what this category cost last month", which
//      suits a subscription billed in another currency: last month's actual
//      charge is the best guess at this month's.
//   2. Percentage rules split what is left — the month's counted income minus
//      the fixed total, never below zero. A payment that lands mid-month just
//      grows the pool, so it gets the same split as everything before it.
//   3. Whatever the percentages do not claim stays unbudgeted.
//
// Fixed and percentage rules can name the same category; their amounts add.
//
// The results are written as ordinary budget records, so the Budgets page,
// Stats and anything else reading budgets sees them without knowing rules
// exist. Each record the rules write carries an `incomeRule` marker holding
// two fingerprints:
//
//   inputsKey — which income transactions were counted, plus the spending a
//               "last month" rule was based on. Exchange rates are NOT in it.
//   ruleKey   — the rules themselves.
//
// A record is rewritten only when a fingerprint changes. Leaving the rate out
// is deliberate: a dollar payment is converted at the rate on the day it is
// first counted, like budgeting it by hand when it arrives, rather than
// drifting with every rate refresh and costing a write and a sync each time.
//
// Months before the current one are rewritten only when their inputs change
// (income dated in them arrived late), never because the rules were edited
// later — last month was budgeted under last month's rules.
//
// A budget the user edits by hand in a month the rules manage is marked
// `incomeRule: { manual: true }`, and the rules leave it alone for that month.

import { format, parseISO, startOfMonth, addMonths, subMonths } from 'date-fns';
import { getEffectiveReportingItems } from './txAdjustments';
import { convertAmount, currencyOfTx, canConvert } from './exchange';

export const DEFAULT_INCOME_RULES = {
  enabled: false,
  // First month the rules manage, 'yyyy-MM'. Months before it are untouched.
  startMonth: null,
  // Income in these categories feeds the pool.
  incomeCategories: [],
  // Income from these payees does not, whatever its category.
  excludedPayees: [],
  // { id, category, kind: 'amount' | 'lastMonth', amount, currency, payee }
  fixed: [],
  // { id, category, percent }
  percent: []
};

// Safety net: never walk further back than this, whatever startMonth says.
const MAX_MONTHS_BACK = 24;

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const isIncome = (tx) => tx.type === 1 || tx.type === 'income';
const isExpense = (tx) => tx.type === 0 || tx.type === 'expense';

export const monthOf = (dateStr) => format(startOfMonth(parseISO(dateStr)), 'yyyy-MM');

export function normaliseIncomeRules(raw) {
  const r = { ...DEFAULT_INCOME_RULES, ...(raw || {}) };
  return {
    enabled: !!r.enabled,
    startMonth: typeof r.startMonth === 'string' && /^\d{4}-\d{2}$/.test(r.startMonth) ? r.startMonth : null,
    incomeCategories: Array.isArray(r.incomeCategories) ? r.incomeCategories.filter(Boolean) : [],
    excludedPayees: Array.isArray(r.excludedPayees) ? r.excludedPayees.filter(Boolean) : [],
    // Rows without a category yet are kept (the settings page adds a row,
    // then the category is picked) but ignored by every calculation.
    fixed: Array.isArray(r.fixed) ? r.fixed.filter(f => f && typeof f === 'object') : [],
    percent: Array.isArray(r.percent) ? r.percent.filter(p => p && typeof p === 'object') : []
  };
}

// Small, stable string hash (FNV-1a). Only used to notice change.
function hash(value) {
  const str = JSON.stringify(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

// Only rows that name a category take part in any calculation.
function activeRules(rules) {
  const r = normaliseIncomeRules(rules);
  return { ...r, fixed: r.fixed.filter(f => f.category), percent: r.percent.filter(p => p.category) };
}

export function ruleKeyOf(rules) {
  const r = activeRules(rules);
  return hash({
    i: [...r.incomeCategories].sort(),
    x: [...r.excludedPayees].sort(),
    f: r.fixed.map(f => [f.category, f.kind || 'amount', Number(f.amount) || 0, f.currency || '', f.payee || '']),
    p: r.percent.map(p => [p.category, Number(p.percent) || 0])
  });
}

/** Categories any rule budgets. */
export function ruleCategories(rules) {
  const r = activeRules(rules);
  return new Set([...r.fixed.map(f => f.category), ...r.percent.map(p => p.category)]);
}

/**
 * Whether the rules decide this category's budget for this month, so the
 * Budgets page can say so and mark a hand edit as an override.
 */
export function isRuleManaged(rules, category, month, existingRecord) {
  const r = normaliseIncomeRules(rules);
  if (!r.enabled || !r.startMonth || month < r.startMonth) return false;
  if (ruleCategories(r).has(category)) return true;
  // A category dropped from the rules still carries the rules' last amount
  // until they set it to zero.
  return !!(existingRecord?.incomeRule && !existingRecord.incomeRule.manual);
}

/**
 * Work out one month's allocation. Pure: everything comes in as arguments.
 *
 * Returns the counted income, each fixed line, the pool the percentages split,
 * the amount per category, and the inputs fingerprint. `missingRates` lists
 * currencies that could not be converted; with any present the result should
 * not be written.
 */
export function computeAllocation({ month, rules, transactions, accounts, baseCurrency, rates }) {
  const r = activeRules(rules);
  const items = getEffectiveReportingItems(transactions || []);
  const missing = new Set();

  const toBase = (amount, currency) => {
    if (!canConvert(currency, baseCurrency, rates)) {
      missing.add(currency);
      return 0;
    }
    return convertAmount(amount, currency, baseCurrency, rates);
  };

  const incomeCats = new Set(r.incomeCategories);
  const excluded = new Set(r.excludedPayees);

  // 1. Counted income.
  const incomeItems = [];
  for (const tx of items) {
    if (!isIncome(tx) || !tx.date || tx.deleted) continue;
    if (monthOf(tx.date) !== month) continue;
    if (!incomeCats.has(tx.category)) continue;
    if (excluded.has(tx.payee)) continue;
    const amount = Math.abs(Number(tx.amount) || 0);
    if (amount === 0) continue;
    const currency = currencyOfTx(tx, accounts, baseCurrency);
    incomeItems.push({ id: tx.id, date: tx.date, payee: tx.payee, category: tx.category, amount, currency, inBase: toBase(amount, currency) });
  }
  const income = round2(incomeItems.reduce((s, i) => s + i.inBase, 0));

  // 2. Fixed lines.
  const prevMonth = format(subMonths(parseISO(`${month}-01`), 1), 'yyyy-MM');
  const fixedLines = r.fixed.map((f) => {
    if (f.kind === 'lastMonth') {
      const basis = items.filter(tx =>
        isExpense(tx) && tx.date && !tx.deleted &&
        monthOf(tx.date) === prevMonth &&
        tx.category === f.category &&
        (!f.payee || tx.payee === f.payee)
      );
      const amount = basis.reduce((s, tx) => {
        const cur = currencyOfTx(tx, accounts, baseCurrency);
        return s + toBase(Math.abs(Number(tx.amount) || 0), cur);
      }, 0);
      return {
        id: f.id, category: f.category, kind: 'lastMonth', payee: f.payee || '',
        amount: round2(amount),
        basis: basis.map(tx => [tx.id, Number(tx.amount) || 0]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))
      };
    }
    const currency = f.currency || baseCurrency;
    return {
      id: f.id, category: f.category, kind: 'amount', currency,
      original: Number(f.amount) || 0,
      amount: round2(toBase(Math.abs(Number(f.amount) || 0), currency))
    };
  });
  const fixedTotal = round2(fixedLines.reduce((s, l) => s + l.amount, 0));

  // 3. The pool the percentages split.
  const pool = round2(Math.max(0, income - fixedTotal));
  const percentLines = r.percent.map(p => ({
    id: p.id, category: p.category,
    percent: Number(p.percent) || 0,
    amount: round2(pool * (Number(p.percent) || 0) / 100)
  }));
  const percentTotal = r.percent.reduce((s, p) => s + (Number(p.percent) || 0), 0);
  const unbudgeted = round2(pool - percentLines.reduce((s, l) => s + l.amount, 0));

  const byCategory = {};
  for (const line of [...fixedLines, ...percentLines]) {
    byCategory[line.category] = round2((byCategory[line.category] || 0) + line.amount);
  }

  const inputsKey = hash({
    i: incomeItems.map(i => [i.id, i.amount, i.currency]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    b: fixedLines.filter(l => l.kind === 'lastMonth').map(l => [l.id, l.basis])
  });

  return {
    month, income, incomeItems, fixedLines, fixedTotal, pool,
    percentLines, percentTotal, unbudgeted, byCategory,
    inputsKey, missingRates: [...missing]
  };
}

function monthsBetween(start, end) {
  const out = [];
  let d = parseISO(`${start}-01`);
  const stop = parseISO(`${end}-01`);
  while (d <= stop) {
    out.push(format(d, 'yyyy-MM'));
    d = addMonths(d, 1);
  }
  return out;
}

/**
 * The budget records the rules want written now. Empty when nothing changed,
 * which is the normal case.
 *
 * `newId` makes ids for records that do not exist yet. `today` is injectable
 * for tests.
 */
export function planIncomeRuleWrites({
  rules, budgets, categories, transactions, accounts, baseCurrency, rates,
  today = new Date(), newId
}) {
  const r = normaliseIncomeRules(rules);
  if (!r.enabled || !r.startMonth) return [];

  const currentMonth = format(startOfMonth(today), 'yyyy-MM');
  if (r.startMonth > currentMonth) return [];
  const earliest = format(subMonths(parseISO(`${currentMonth}-01`), MAX_MONTHS_BACK), 'yyyy-MM');
  const from = r.startMonth < earliest ? earliest : r.startMonth;

  const knownCats = new Set((categories || []).map(c => c.name));
  const ruleKey = ruleKeyOf(r);
  const managedCats = ruleCategories(r);
  const live = (budgets || []).filter(b => !b.deleted);
  const writes = [];

  for (const month of monthsBetween(from, currentMonth)) {
    const isCurrent = month === currentMonth;
    const alloc = computeAllocation({ month, rules: r, transactions, accounts, baseCurrency, rates });
    // Without a rate the dollar income would count at face value in rupees.
    if (alloc.missingRates.length > 0) continue;

    const monthRecords = live.filter(b => b.month === month);
    const cats = new Set(managedCats);
    for (const b of monthRecords) {
      if (b.incomeRule && !b.incomeRule.manual) cats.add(b.category);
    }

    for (const category of cats) {
      if (!knownCats.has(category)) continue;
      const existing = monthRecords.find(b => b.category === category);
      if (existing?.incomeRule?.manual) continue;

      const marker = existing?.incomeRule;
      const stale = !marker
        || marker.inputsKey !== alloc.inputsKey
        || (isCurrent && marker.ruleKey !== ruleKey);
      if (!stale) continue;

      const amount = alloc.byCategory[category] || 0;
      // Nothing to budget and nothing there: no record needed.
      if (!existing && amount === 0) continue;

      writes.push({
        ...(existing || {}),
        id: existing ? existing.id : newId(),
        category,
        month,
        amount,
        rollover: existing ? existing.rollover : rolloverFor(live, category, month),
        incomeRule: { inputsKey: alloc.inputsKey, ruleKey }
      });
    }
  }

  return writes;
}

// A new month's record follows the category's most recent earlier one, so a
// category that does not roll over keeps not rolling over.
function rolloverFor(budgets, category, month) {
  const earlier = budgets
    .filter(b => b.category === category && b.month < month)
    .sort((a, b) => b.month.localeCompare(a.month));
  return earlier.length > 0 && earlier[0].rollover !== undefined ? earlier[0].rollover : true;
}
