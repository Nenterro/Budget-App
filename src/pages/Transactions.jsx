import { useState, useMemo, useEffect, useRef, Suspense } from 'react';
import CurrencyModeToggle from '../components/CurrencyModeToggle';
import { useBaseMoney } from '../hooks/useBaseMoney';
import { lazyWithReload } from '../utils/staleChunk';
import { AnimatePresence } from 'framer-motion';
import { useData } from '../context/DataContext';
import {
  Search, Filter, Users, Plus, Edit2, Trash2, Settings,
  ShoppingBag, Tv, Coffee, Car, Home, Receipt, ArrowRightLeft, Box
} from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { formatCurrency, getCurrencySymbol } from '../utils/format';
import { format, isToday, isYesterday, parseISO } from 'date-fns';
import { resolvePeriodRange, isWithinRange, PERIODS } from '../utils/periodRange';
import { ErrorBoundary } from '../components/ErrorBoundary';
import './Transactions.css';


const getCategoryDetails = (category, type) => {
  const cat = (category || '').toLowerCase();
  if (type === 'transfer' || type === 2) return { icon: ArrowRightLeft, color: '#a855f7' };
  if (cat.includes('food') || cat.includes('grocer') || cat.includes('coffee')) return { icon: Coffee, color: '#f59e0b' };
  if (cat.includes('shop') || cat.includes('cloth')) return { icon: ShoppingBag, color: '#ec4899' };
  if (cat.includes('transport') || cat.includes('gas') || cat.includes('car')) return { icon: Car, color: '#3b82f6' };
  if (cat.includes('home') || cat.includes('rent') || cat.includes('util')) return { icon: Home, color: '#8b5cf6' };
  if (cat.includes('entertain') || cat.includes('movie') || cat.includes('tv')) return { icon: Tv, color: '#14b8a6' };
  if (cat.includes('bill') || cat.includes('fee')) return { icon: Receipt, color: '#ef4444' };
  return { icon: Box, color: '#6366f1' };
};

// Shares the lazily loaded chunk with the one Layout mounts for the FAB.
const AddTransactionModal = lazyWithReload(() => import('../components/AddTransactionModal'));
// Opened from a button, so there is no reason for it to be in the bundle that
// renders the transaction list.
const ExpenseSharingModal = lazyWithReload(() => import('../components/ExpenseSharingModal'));
import UnifiedDropdown from '../components/UnifiedDropdown';
import UnifiedCalendar from '../components/UnifiedCalendar';
import FilterModal from '../components/FilterModal';
import { usePageSettings, useAppearanceSettings } from '../context/SettingsContext';

const ROW_BATCH = 60;

// Rows are mounted only while near the screen. Every row is a blurred glass
// panel, and on iOS each backdrop-filter is its own GPU layer: with the whole
// list mounted, a few hundred rows used up the page's memory and iOS killed it
// ("A problem repeatedly occurred"). A row more than this far above or below
// the visible area is swapped for an empty box of the height it had, so the
// scroll position holds, and it is put back as it comes within range again.
const NEAR_SCREEN_MARGIN = '1000px 0px';

// One observer for every row, rather than one each.
let rowObserver = null;
const rowCallbacks = new Map();
function observeRow(el, onChange) {
  if (typeof IntersectionObserver === 'undefined') return () => {};
  if (!rowObserver) {
    rowObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) rowCallbacks.get(entry.target)?.(entry.isIntersecting);
    }, { rootMargin: NEAR_SCREEN_MARGIN });
  }
  rowCallbacks.set(el, onChange);
  rowObserver.observe(el);
  return () => {
    rowObserver.unobserve(el);
    rowCallbacks.delete(el);
  };
}

function TxRowSlot({ children }) {
  const ref = useRef(null);
  const heightRef = useRef(0);
  const [near, setNear] = useState(true);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    return observeRow(el, (isNear) => {
      // Measured while the row is still mounted, just before it goes.
      if (!isNear) heightRef.current = el.offsetHeight;
      setNear(isNear);
    });
  }, []);

  return (
    <div
      ref={ref}
      style={{ display: 'flex', flexDirection: 'column', gap: '2px', marginBottom: '12px', ...(near ? {} : { height: heightRef.current }) }}
    >
      {near ? children : null}
    </div>
  );
}

export default function Transactions() {
  const { transactions, deleteTransaction, accounts, categories, payees } = useData();
  const [searchQuery, setSearchQuery] = useState('');

  // Independent Page Filter state
  const { selectedPeriod, setSelectedPeriod, customRange, setCustomPeriodRange, filterState, setFilterState } = usePageSettings('transactions');

  const { baseCurrency } = useAppearanceSettings();
  // Shown on the filter modal's amount fields instead of a hardcoded $.
  const filterCurrencySymbol = getCurrencySymbol(baseCurrency);

  const [showCustomRangeModal, setShowCustomRangeModal] = useState(false);
  const [showFilterModal, setShowFilterModal] = useState(false);
  const [showExpenseSharingModal, setShowExpenseSharingModal] = useState(false);
  const [editingTx, setEditingTx] = useState(null);
  const [openTxId, setOpenTxId] = useState(null);

  // Click away to close action menu
  useEffect(() => {
    const handleGlobalClick = (e) => {
      if (!e.target.closest('.tx-row')) {
        setOpenTxId(null);
      }
    };
    if (openTxId) {
      document.addEventListener('click', handleGlobalClick);
    }
    return () => document.removeEventListener('click', handleGlobalClick);
  }, [openTxId]);

  // Filter Logic

  const money = useBaseMoney();

  const filteredTransactions = useMemo(() => {
    let flattened = [];
    transactions.forEach(tx => {
      if (tx.splits && tx.splits.length > 0 && tx.type !== 2) {
        tx.splits.forEach(s => {
          flattened.push({
            ...tx,
            originalTx: tx,
            isSplitChild: true,
            id: `${tx.id}-${s.id}`,
            amount: s.amount,
            category: s.category || 'Unspecified',
            payee: s.payee || 'Unspecified',
            account: s.account || tx.account
          });
        });
      } else {
        flattened.push({ ...tx, originalTx: tx });
      }
    });

    let result = flattened;

    // 1. Period Filter — whole-day and inclusive on both ends, shared with the
    // other pages. See src/utils/periodRange.js.
    const periodRange = resolvePeriodRange(selectedPeriod, customRange);
    if (periodRange.start) {
      result = result.filter(tx => isWithinRange(tx.date, periodRange));
    }
    // 2. Search Filter
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      result = result.filter(tx =>
        (tx.payee && tx.payee.toLowerCase().includes(q)) ||
        (tx.category && tx.category.toLowerCase().includes(q)) ||
        (tx.account && tx.account.toLowerCase().includes(q)) ||
        (tx.note && tx.note.toLowerCase().includes(q))
      );
    }

    // 3. Advanced Filters (from FilterModal)
    if (filterState.excludedCategories.size > 0) {
      result = result.filter(tx => !filterState.excludedCategories.has(tx.category));
    }
    if (filterState.excludedPayees.size > 0) {
      result = result.filter(tx => !filterState.excludedPayees.has(tx.payee));
    }
    if (filterState.excludedAccounts.size > 0) {
      result = result.filter(tx => !filterState.excludedAccounts.has(tx.account));
    }
    // Magnitude, not signed value: expenses are stored negative, so a signed
    // comparison against "min 100" silently excluded every expense there is.
    // The limits are typed in the filter's own currency and converted into
    // each transaction's (see passesAmountFilter in src/utils/money.js).
    if ((filterState.minAmount !== '' && filterState.minAmount !== null) || (filterState.maxAmount !== '' && filterState.maxAmount !== null)) {
      result = result.filter(tx => money.passesAmount(tx, filterState));
    }

    // Newest first, so the first batch rendered is the most recent. Some
    // in-place updates leave the list in insertion order.
    return result.sort((a, b) => new Date(b.date) - new Date(a.date));
  }, [transactions, selectedPeriod, searchQuery, filterState, customRange, money]);

  // Rows are rendered a batch at a time, more as the end comes into view.
  // Rendering every transaction in the period at once (all of them, on "All
  // Time") was what made this page slow to open and, on iPhone, run out of
  // memory. A new filter or search starts again from the first batch.
  const [visibleCount, setVisibleCount] = useState(ROW_BATCH);
  useEffect(() => { setVisibleCount(ROW_BATCH); }, [selectedPeriod, searchQuery, filterState, customRange]);
  const hasMore = filteredTransactions.length > visibleCount;
  const loadMoreRef = useRef(null);
  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el || !hasMore || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(e => e.isIntersecting)) setVisibleCount(c => c + ROW_BATCH);
    }, { rootMargin: '800px 0px' });
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, visibleCount]);

  // Grouping Logic
  const groupedTransactions = useMemo(() => {
    const groups = {};
    filteredTransactions.slice(0, visibleCount).forEach(tx => {
      const d = parseISO(tx.date);
      const key = format(d, 'yyyy-MM-dd');
      if (!groups[key]) groups[key] = [];
      groups[key].push(tx);
    });
    // Sort keys descending
    return Object.keys(groups).sort((a, b) => b.localeCompare(a)).map(key => ({
      dateString: key,
      transactions: groups[key]
    }));
  }, [filteredTransactions, visibleCount]);

  const formatDateHeader = (dateStr) => {
    const d = parseISO(dateStr);
    if (isToday(d)) return "Today";
    if (isYesterday(d)) return "Yesterday";
    return format(d, 'EEEE, MMM d, yyyy');
  };

  const hasActiveFilters = filterState.excludedCategories.size > 0 ||
    filterState.excludedPayees.size > 0 ||
    filterState.excludedAccounts.size > 0 ||
    filterState.minAmount ||
    filterState.maxAmount;

  return (
    <div className="page-container tx-page">
      {/* Header */}
      <div className="tx-header">
        <h1 className="page-title desktop-only" style={{ margin: 0 }}>Transactions</h1>

        <div className="tx-header-actions">
          <div className="tx-controls">
            <NavLink to="/" className="mobile-only icon-btn" title="Home" style={{ textDecoration: 'none' }}>
              <Home size={20} />
            </NavLink>
            <div style={{ flex: '1 1 auto', minWidth: '160px', maxWidth: '250px', marginRight: 'auto' }}>
              <UnifiedDropdown
                value={selectedPeriod}
                onChange={(val) => {
                  if (val === 'Custom Range') {
                    setShowCustomRangeModal(true);
                  } else {
                    setSelectedPeriod(val);
                  }
                }}
                options={PERIODS.map(p => ({ label: p, value: p }))}
              />
            </div>

            <CurrencyModeToggle />

            <button
              className={`icon-btn relative ${hasActiveFilters ? 'active-filter' : ''}`}
              title="Filter"
              onClick={() => setShowFilterModal(true)}
            >
              <Filter size={20} />
              {hasActiveFilters && (
                <span className="filter-badge"></span>
              )}
            </button>
            <button
              className="icon-btn group-btn relative"
              title="Expense Sharing"
              onClick={() => setShowExpenseSharingModal(true)}
            >
              <Users size={20} />
              {transactions.some(t => t.isExpenseShare && t.expenseShares && t.expenseShares.some(s => !s.settled)) && (
                <span className="filter-badge" style={{ background: '#f59e0b' }}></span>
              )}
            </button>
          </div>

          <div className="tx-search-bar">
            <Search size={18} className="search-icon" />
            <input
              type="text"
              placeholder="Search transactions..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        </div>
      </div>

      {/* List */}
      <div className="tx-list">
        {groupedTransactions.length === 0 ? (
          <div className="empty-state">
            <Search size={48} className="empty-icon" />
            <p>No transactions found</p>
          </div>
        ) : (
          groupedTransactions.map(group => (
            <div key={group.dateString} className="tx-group">
              <h3 className="tx-date-header">{formatDateHeader(group.dateString)}</h3>

              <div className="tx-group-items">
                {group.transactions.map(tx => {
                  const { icon: Icon, color } = getCategoryDetails(tx.category, tx.type);

                  return (
                    <TxRowSlot key={tx.id}>
                      <div
                        className={`tx-row glass-panel ${openTxId === tx.id ? 'is-open' : ''}`}
                        onClick={() => setOpenTxId(openTxId === tx.id ? null : tx.id)}
                        style={{ marginBottom: 0 }}
                      >
                        <div className="tx-icon" style={{ backgroundColor: `${color}33`, color: color }}>
                          <Icon size={18} />
                        </div>

                        <div className="tx-main">
                          <div className="tx-payee">
                            {tx.payee || 'Unspecified'}
                            {tx.isSplitChild && <span style={{ fontSize: '10px', background: 'rgba(255,255,255,0.1)', padding: '2px 6px', borderRadius: '4px', marginLeft: '8px', color: 'var(--text-secondary)' }}>SPLIT PART</span>}
                            {tx.isExpenseShare && <span style={{ fontSize: '10px', background: 'rgba(245,158,11,0.15)', color: '#f59e0b', padding: '2px 6px', borderRadius: '4px', marginLeft: '8px', fontWeight: 600 }}>SHARED</span>}
                          </div>
                          <div className="tx-meta">
                            <span className="tx-category" style={{ color: color }}>{tx.category}</span>
                            <span className="tx-dot">•</span>
                            <span className="tx-account">{tx.account}</span>
                          </div>
                          {tx.note && <div className="tx-note">{tx.note}</div>}
                        </div>

                        <div className="tx-right">
                          <div className={`tx-amount ${tx.type === 0 || tx.type === 'expense' ? 'expense' : tx.type === 1 || tx.type === 'income' ? 'income' : 'transfer'}`}>
                            {(() => {
                              // Unified mode restates the amount in base and keeps
                              // the original underneath; a transfer's received leg
                              // stays as it landed.
                              const shown = money.show(tx.amount, money.currencyOf(tx));
                              const isTransfer = tx.type === 2 || tx.type === 'transfer';
                              const received = isTransfer && tx.receivedAmount
                                ? `→ ${getCurrencySymbol(money.accountCurrency(tx.transferTo))}${formatCurrency(tx.receivedAmount)}`
                                : null;
                              const sub = [shown.original, received].filter(Boolean).join(' ');
                              return (
                                <>
                                  {shown.text}
                                  {sub && (
                                    <span style={{ fontSize: '11px', opacity: 0.7, display: 'block', marginTop: '2px', color: 'var(--text-secondary)' }}>
                                      {sub}
                                    </span>
                                  )}
                                </>
                              );
                            })()}
                          </div>
                          <div className="tx-actions">
                            <button
                              className="action-btn edit"
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingTx(tx.originalTx);
                              }}
                              title="Edit"
                            ><Edit2 size={16} /></button>
                            <button
                              className="action-btn delete"
                              onClick={(e) => { e.stopPropagation(); deleteTransaction(tx.originalTx.id); }}
                              title="Delete"
                            ><Trash2 size={16} /></button>
                          </div>
                        </div>
                      </div>
                    </TxRowSlot>
                  );
                })}
              </div>
            </div>
          ))
        )}
        {hasMore && <div ref={loadMoreRef} className="tx-load-more" aria-hidden="true" />}
      </div>

        <ErrorBoundary fallback={<div>Something went wrong loading the form.</div>}>
          <AnimatePresence>
            {!!editingTx && (
              <Suspense fallback={null}>
                <AddTransactionModal
                  isOpen={!!editingTx}
                  onClose={() => setEditingTx(null)}
                  initialData={editingTx}
                />
              </Suspense>
            )}
          </AnimatePresence>
        </ErrorBoundary>
      <AnimatePresence>
        {showCustomRangeModal && (
          <UnifiedCalendar
            mode="range"
            value={customRange}
            onChange={(range) => setCustomPeriodRange(range)}
            onClose={() => setShowCustomRangeModal(false)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showFilterModal && (
          <FilterModal
            title="Filter Transactions"
            transactions={transactions}
            categories={categories}
            payees={payees}
            accounts={accounts}
            currencySymbol={filterCurrencySymbol}
            initialState={filterState}
            onApply={(newState) => {
              setFilterState(newState);
              setShowFilterModal(false);
            }}
            onClose={() => setShowFilterModal(false)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showExpenseSharingModal && (
          <Suspense fallback={null}>
            <ExpenseSharingModal
              isOpen={showExpenseSharingModal}
              onClose={() => setShowExpenseSharingModal(false)}
            />
          </Suspense>
        )}
      </AnimatePresence>
    </div>
  );
}
