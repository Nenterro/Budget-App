import { startOfMonth, format, parseISO } from 'date-fns';
import { convertAmount } from './exchange';
import { getEffectiveReportingItems } from './txAdjustments';

export function getMonthString(date = new Date()) {
  return format(startOfMonth(date), 'yyyy-MM');
}

// `options.holdFromMonth` ('yyyy-MM') changes one thing: what happens when a
// budget with roll over OFF reaches the end of its month. Normally its leftover
// is dropped there (the month view shows a fresh start). With holdFromMonth set,
// that only happens for months before holdFromMonth; from that month on the
// leftover is kept, because the month has not ended yet and the money is still
// assigned. Ready to Assign uses this; the month view does not.
export function calculateBudgets(rawTransactions, accounts, categories, budgets, exchangeRates, baseCurrency, targetMonthStr, options = {}) {
  const { holdFromMonth } = options;
  // Budget activity is measured the same way Stats and Graphs measure spending:
  // a shared expense charges only YOUR portion to its category, with the part
  // other people still owe reported under "Loan". Feeding raw transactions in
  // here charged the whole shared amount to the category, so the Budgets page
  // and the Stats page disagreed about the same expense.
  const transactions = getEffectiveReportingItems(rawTransactions || []);

  // 1. Group transactions by month and category
  const activityByMonthCat = {}; // { '2026-07': { 'Groceries': -150 } }
  
  transactions.forEach(tx => {
    if (tx.type === 0 || tx.type === 'expense') {
      const processItem = (cat, amt, accName) => {
        const monthStr = format(startOfMonth(parseISO(tx.date)), 'yyyy-MM');
        
        let txCurrency = tx.currency;
        if (!txCurrency) {
          const acc = accounts?.find(a => a.id === accName || a.name === accName);
          txCurrency = acc ? (acc.currency || 'USD') : baseCurrency;
        }
        
        let finalAmt = Math.abs(amt);
        if (txCurrency !== baseCurrency && exchangeRates) {
          finalAmt = convertAmount(finalAmt, txCurrency, baseCurrency, exchangeRates);
        }
        
        if (!activityByMonthCat[monthStr]) activityByMonthCat[monthStr] = {};
        activityByMonthCat[monthStr][cat] = (activityByMonthCat[monthStr][cat] || 0) - finalAmt;
      };

      if (tx.splits && tx.splits.length > 0) {
        tx.splits.forEach(s => processItem(s.category || 'Uncategorized', s.amount, s.account));
      } else {
        processItem(tx.category || 'Uncategorized', tx.amount, tx.account);
      }
    }
  });

  // 2. Map budgets
  const budgetsByMonthCat = {};
  budgets.forEach(b => {
    if (!budgetsByMonthCat[b.month]) budgetsByMonthCat[b.month] = {};
    budgetsByMonthCat[b.month][b.category] = b;
  });

  // 3. Get list of all months from earliest to targetMonthStr
  let allMonths = new Set([...Object.keys(activityByMonthCat), ...Object.keys(budgetsByMonthCat)]);
  allMonths.add(targetMonthStr);
  let sortedMonths = Array.from(allMonths).sort();
  // only keep up to targetMonthStr
  sortedMonths = sortedMonths.filter(m => m <= targetMonthStr);

  // 4. Calculate month by month
  const categoryBalances = {}; // Tracks running balance
  
  // We want to return data for the targetMonthStr
  const targetMonthData = {
    categories: [],
    totalBudgeted: 0
  };

  sortedMonths.forEach(month => {
    const isTarget = month === targetMonthStr;
    
    categories.forEach(catObj => {
      const cat = catObj.name;
      const budgetRecord = budgetsByMonthCat[month]?.[cat] || {};
      const assigned = budgetRecord.amount || 0;
      const activity = activityByMonthCat[month]?.[cat] || 0;
      const rollover = budgetRecord.rollover !== undefined ? budgetRecord.rollover : true; // Default true
      
      const startingBalance = categoryBalances[cat] || 0;
      const available = startingBalance + assigned + activity;
      
      if (isTarget) {
        targetMonthData.categories.push({
          name: cat,
          assigned,
          activity,
          available,
          rollover
        });
        targetMonthData.totalBudgeted += assigned;
      }
      
      // Setup next month's starting balance
      if (rollover) {
        categoryBalances[cat] = available;
      } else if (holdFromMonth && month >= holdFromMonth) {
        // This month hasn't ended yet (or is a future month already budgeted),
        // so its unspent money is still assigned and must stay out of Ready to
        // Assign. An overspend isn't carried: the cash is already gone, and it
        // would be wiped at month end anyway.
        categoryBalances[cat] = Math.max(0, available);
      } else {
        categoryBalances[cat] = 0;
      }
    });
  });

  return targetMonthData;
}

// Ready to Assign: all cash, minus every category's unspent assigned money.
//
// A roll-over category's money stays assigned until it's spent, so it is read
// at the far-future month. A category with roll over OFF keeps its budget
// assigned only until its month ends: this month's (and any future month's)
// unspent budget is held, and once the month is over the leftover comes back
// to Ready to Assign. Reading every category at the far-future month, as this
// used to, treated roll-over-off money as already expired, so it was never
// taken out at all.
export function calculateReadyToAssign(transactions, accounts, categories, budgets, exchangeRates, baseCurrency, currentMonthStr = getMonthString()) {
  const totalCash = calculateTotalBalance(transactions, accounts, exchangeRates, baseCurrency);
  const held = calculateBudgets(transactions, accounts, categories, budgets || [], exchangeRates, baseCurrency, '9999-12', { holdFromMonth: currentMonthStr });
  let assigned = 0;
  held.categories.forEach(c => {
    if (c.available > 0) assigned += c.available;
  });
  return totalCash - assigned;
}

export function calculateTotalBalance(transactions, accounts, exchangeRates, baseCurrency, endDate) {
  let total = 0;
  
  if (accounts) {
    accounts.forEach(acc => {
      const cur = acc.currency || 'USD';
      const initBal = Number(acc.initialBalance) || 0;
      const rate = exchangeRates?.[cur] || 1;
      const baseRate = exchangeRates?.[baseCurrency] || 1;
      total += (initBal / rate) * baseRate;
    });
  }

  const endT = endDate ? endDate.getTime() : null;

  transactions.forEach(tx => {
    const txTime = parseISO(tx.date).getTime();
    if (!endT || txTime <= endT) {
      if (tx.splits && tx.splits.length > 0 && tx.type !== 2) {
        tx.splits.forEach(s => {
          const acc = accounts?.find(a => a.name === s.account);
          const cur = acc ? (acc.currency || 'USD') : 'USD';
          const rate = exchangeRates?.[cur] || 1;
          const baseRate = exchangeRates?.[baseCurrency] || 1;
          total += (s.amount / rate) * baseRate;
        });
      } else {
        const acc = accounts?.find(a => a.name === tx.account);
        const cur = acc ? (acc.currency || 'USD') : 'USD';
        
        if (tx.type !== 2) {
          const rate = exchangeRates?.[cur] || 1;
          const baseRate = exchangeRates?.[baseCurrency] || 1;
          total += (tx.amount / rate) * baseRate;
        } else if (tx.type === 2) {
          const destAcc = accounts?.find(a => a.name === tx.transferTo);
          const destCur = destAcc ? (destAcc.currency || 'USD') : 'USD';
          const destAmt = tx.receivedAmount || Math.abs(tx.amount);
          
          const srcRate = exchangeRates?.[cur] || 1;
          const destRate = exchangeRates?.[destCur] || 1;
          const baseRate = exchangeRates?.[baseCurrency] || 1;
          
          total += (tx.amount / srcRate) * baseRate; 
          total += (destAmt / destRate) * baseRate; 
        }
      }
    }
  });

  return total;
}
