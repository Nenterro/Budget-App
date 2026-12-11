import { useEffect, useRef } from 'react';
import { useData } from '../context/DataContext';
import { useAppearanceSettings, useIncomeRuleSettings } from '../context/SettingsContext';
import { planIncomeRuleWrites } from '../utils/incomeRules';
import { generateId } from '../store/db';

// Waits this long after the last change before planning, so a sync that
// lands several transactions at once is budgeted once, not once per row.
const SETTLE_MS = 1500;

/**
 * Keeps rule-managed budgets in step with income while the app is open.
 * Mounted once, in Layout. Writes only what planIncomeRuleWrites says has
 * changed, which is usually nothing.
 */
export default function useIncomeRuleRunner() {
  const {
    transactions, accounts, categories, budgets, exchangeRates, exchangeRateInfo,
    saveBudget, dataReady
  } = useData();
  const { baseCurrency, rateSource } = useAppearanceSettings();
  const { incomeRules } = useIncomeRuleSettings();
  const runningRef = useRef(false);
  // The provider hands out a new saveBudget, and the settings hook new rule
  // objects, on every render. Keyed on content and read through refs so an
  // unrelated re-render does not restart the settle timer.
  const rulesKey = JSON.stringify(incomeRules);
  const latest = useRef({});
  latest.current = { incomeRules, saveBudget };

  // The rates must be the ones the settings ask for. Right after startup they
  // can still be the market rates loaded before settings arrived from the
  // server, and a dollar payment budgeted at those would be off.
  const ratesReady = !!exchangeRateInfo
    && exchangeRateInfo.source === rateSource
    && exchangeRateInfo.baseCurrency === baseCurrency
    && !!exchangeRates && Object.keys(exchangeRates).length > 0;

  useEffect(() => {
    if (!incomeRules.enabled || !dataReady || !ratesReady) return undefined;
    // An empty list means data has not loaded, not that there is no income.
    if (!transactions || transactions.length === 0) return undefined;

    const timer = setTimeout(async () => {
      if (runningRef.current) return;
      runningRef.current = true;
      try {
        const { incomeRules: rules, saveBudget: save } = latest.current;
        const writes = planIncomeRuleWrites({
          rules,
          budgets,
          categories,
          transactions,
          accounts,
          baseCurrency,
          rates: exchangeRates,
          newId: generateId
        });
        for (const record of writes) {
          await save(record);
        }
      } catch (err) {
        console.error('Income rules could not update budgets:', err);
      } finally {
        runningRef.current = false;
      }
    }, SETTLE_MS);

    return () => clearTimeout(timer);
  }, [rulesKey, dataReady, ratesReady, transactions, accounts, categories, budgets, exchangeRates, baseCurrency]);
}
