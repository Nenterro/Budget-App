/**
 * Processes raw transactions into effective reporting items for Stats, Charts, Graphs, and Widgets.
 * 
 * Rules:
 * 1. Shared Expenses (isExpenseShare = true):
 *    - User's personal share (Total - Others' Shares) hits the primary selected Category and Payee.
 *    - Pending participant shares hit Category "Loan" with Payee = Participant Name.
 *    - Repaid / settled participant shares cancel out to $0 and are excluded from stats & charts.
 *    - Written-off amounts are already removed from share.amount, so they are
 *      not subtracted a second time here; the Bad Debt transaction created
 *      alongside the write-off carries that portion instead.
 * 2. Child Repayment Transactions (isRepayment = true):
 *    - Excluded from income reporting since the corresponding loan expense is also neutralized ($0 net effect).
 *    - Also matched against the ids in each parent's `repayments[]` ledger, so a
 *      repayment whose flags were stripped (editing one through the transaction
 *      form used to do exactly that) is still wiped from income.
 * 3. Split Transactions (splits[] non-empty, not a transfer):
 *    - Reported as one item per split, under that split's category, payee and
 *      account, instead of as a single "Split" item.
 */

export function getEffectiveReportingItems(transactions = []) {
  if (!Array.isArray(transactions) || transactions.length === 0) {
    return [];
  }

  // The parents' own ledgers are the authoritative record of which transactions
  // are repayments — a flag on the child can go missing, this cannot.
  const repaymentTxIds = new Set();
  for (const tx of transactions) {
    for (const record of tx.repayments || []) {
      if (record.linkedTxId) repaymentTxIds.add(record.linkedTxId);
    }
  }

  const result = [];

  for (const tx of transactions) {
    // 1. Exclude child repayment income transactions (linked to parent shared expenses)
    if (tx.isRepayment || repaymentTxIds.has(tx.id) || (tx.parentExpenseShareTxId && tx.type === 1 && !tx.isWriteOff)) {
      continue;
    }

    // 2. Handle Shared Expenses
    if (tx.isExpenseShare && Array.isArray(tx.expenseShares) && tx.expenseShares.length > 0) {
      const isNegative = tx.amount < 0;
      const totalAmount = Math.abs(tx.amount || 0);

      // Calculate sum of initial shares assigned to others
      const othersInitialTotal = tx.expenseShares.reduce((acc, s) => acc + (s.amount || 0), 0);
      const userShareAmount = Math.max(0, totalAmount - othersInitialTotal);

      // Emit user's personal share under primary Category and Payee
      if (userShareAmount > 0) {
        result.push({
          ...tx,
          id: `${tx.id}_user_share`,
          amount: isNegative ? -userShareAmount : userShareAmount,
          category: tx.category || 'Uncategorized',
          payee: tx.payee || 'Shared Expense'
        });
      }

      // Process participant shares
      for (const share of tx.expenseShares) {
        const totalRepaid = (tx.repayments || [])
          .filter(r => r.personName === share.name)
          .reduce((acc, r) => acc + (r.amount || 0), 0);

        // Writing off already reduces `share.amount` (and the parent's total by
        // the same figure, with a matching Bad Debt transaction taking its
        // place). Subtracting the write-off again here understated the
        // outstanding loan in stats, charts and widgets — a partial write-off
        // made the whole remaining loan disappear from reporting.
        const pendingAmount = Math.max(0, share.amount - totalRepaid);

        // Only report UNSETTLED / PENDING loan portions under "Loan" category & Participant Payee
        // Repaid / settled loans (pendingAmount === 0) are excluded (cancel out to $0)
        if (pendingAmount > 0) {
          result.push({
            ...tx,
            id: `${tx.id}_loan_${share.id || share.name}`,
            amount: isNegative ? -pendingAmount : pendingAmount,
            category: 'Loan',
            payee: share.name,
            isUnsettledLoan: true
          });
        }
      }
    } else if (Array.isArray(tx.splits) && tx.splits.length > 0 && tx.type !== 2) {
      // 3. Split transactions: one item per split, carrying that split's own
      //    category, payee, account and amount. The parent itself is stored as
      //    category "Split" / payee "Split", so passing it through showed every
      //    split purchase as a single "Split" slice in charts and stats.
      const sign = (tx.amount || 0) < 0 || ((tx.amount || 0) === 0 && tx.type === 0) ? -1 : 1;
      tx.splits.forEach((split, index) => {
        result.push({
          ...tx,
          id: `${tx.id}_split_${split.id ?? index}`,
          amount: sign * Math.abs(Number(split.amount) || 0),
          category: split.category || 'Uncategorized',
          payee: split.payee || 'Unspecified',
          account: split.account || tx.account,
          splits: [],
          parentTxId: tx.id,
          isSplitChild: true
        });
      });
    } else {
      // 4. Regular non-shared transactions pass through intact
      result.push(tx);
    }
  }

  return result;
}
