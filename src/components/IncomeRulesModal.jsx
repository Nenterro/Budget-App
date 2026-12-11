import { useState, useMemo, useEffect } from 'react';
import { X, Plus, Trash2, DollarSign, Lock, PieChart, XCircle, Calendar } from 'lucide-react';
import { format } from 'date-fns';
import { useData } from '../context/DataContext';
import { useAppearanceSettings, useIncomeRuleSettings } from '../context/SettingsContext';
import UnifiedDropdown from './UnifiedDropdown';
import ModalWrapper from './ModalWrapper';
import { computeAllocation } from '../utils/incomeRules';
import { generateId } from '../store/db';
import { formatCurrency, getCurrencySymbol } from '../utils/format';
import '../pages/AutomationSettings.css';
import './IncomeRulesModal.css';

/**
 * Income rules: fixed amounts off the top, then percentages of the rest.
 * The logic lives in src/utils/incomeRules.js; this modal, opened from the
 * Budgets page, edits the rules and previews what they do to the current
 * month. It used to be a Settings page (/settings/income-rules, which now
 * redirects here).
 *
 * Render it inside an AnimatePresence, like every ModalWrapper modal.
 */

const thisMonth = () => format(new Date(), 'yyyy-MM');

// Text input that commits on blur or Enter, not per keystroke: every commit
// is a settings write and a sync round trip.
function CommitInput({ value, onCommit, placeholder, inputMode = 'decimal', suffix }) {
  const [draft, setDraft] = useState(String(value ?? ''));
  useEffect(() => { setDraft(String(value ?? '')); }, [value]);
  const commit = () => {
    const n = parseFloat(String(draft).replace(/,/g, ''));
    if (!Number.isFinite(n) || n < 0) { setDraft(String(value ?? '')); return; }
    if (n !== Number(value)) onCommit(n);
  };
  return (
    <div className="ir-number">
      <input
        type="text"
        inputMode={inputMode}
        value={draft}
        placeholder={placeholder}
        onChange={e => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      />
      {suffix && <span className="ir-suffix">{suffix}</span>}
    </div>
  );
}

function SectionHead({ icon: Icon, title, children }) {
  return (
    <div className="am-section-head">
      <div className="am-section-icon"><Icon size={16} /></div>
      <div className="am-section-titles">
        <h2>{title}</h2>
        <p>{children}</p>
      </div>
    </div>
  );
}

// A list of names (income categories, excluded payees) picked from a dropdown.
function NameList({ names, options, onChange, emptyText, addLabel }) {
  const remaining = options.filter(o => !names.includes(o.value));
  return (
    <>
      {names.length === 0 ? (
        <div className="am-empty">{emptyText}</div>
      ) : (
        <div className="am-rows">
          {names.map(name => (
            <div className="am-row" key={name}>
              <div className="am-value"><input type="text" value={name} readOnly /></div>
              <button className="am-delete" type="button" title="Remove" onClick={() => onChange(names.filter(n => n !== name))}>
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </div>
      )}
      {remaining.length > 0 && (
        <div className="ir-add-dropdown">
          <UnifiedDropdown
            value=""
            options={remaining}
            onChange={(v) => v && onChange([...names, v])}
            placeholder={`${addLabel}…`}
          />
        </div>
      )}
    </>
  );
}

export default function IncomeRulesModal({ onClose }) {
  const { transactions, accounts, categories, payees, exchangeRates } = useData();
  const { baseCurrency } = useAppearanceSettings();
  const { incomeRules, setIncomeRules } = useIncomeRuleSettings();
  const sym = getCurrencySymbol(baseCurrency);

  const categoryOptions = categories.map(c => ({ value: c.name, label: c.name }));
  const payeeOptions = payees.map(p => ({ value: p.name, label: p.name }));
  const currencyOptions = [...new Set([baseCurrency, ...accounts.map(a => a.currency || 'USD')])]
    .map(c => ({ value: c, label: c }));

  const update = (patch) => setIncomeRules(cur => ({ ...cur, ...patch }));
  const updateRow = (list, id, patch) => update({ [list]: incomeRules[list].map(r => (r.id === id ? { ...r, ...patch } : r)) });
  const removeRow = (list, id) => update({ [list]: incomeRules[list].filter(r => r.id !== id) });

  const toggleEnabled = () => {
    if (incomeRules.enabled) update({ enabled: false });
    else update({ enabled: true, startMonth: incomeRules.startMonth || thisMonth() });
  };

  const month = thisMonth();
  const preview = useMemo(
    () => computeAllocation({ month, rules: incomeRules, transactions, accounts, baseCurrency, rates: exchangeRates }),
    [month, incomeRules, transactions, accounts, baseCurrency, exchangeRates]
  );

  const percentTotal = incomeRules.percent.reduce((s, p) => s + (Number(p.percent) || 0), 0);
  const leftPercent = Math.round((100 - percentTotal) * 100) / 100;

  const startOptions = (() => {
    const set = new Set([month, incomeRules.startMonth].filter(Boolean));
    const d = new Date();
    for (let i = 1; i <= 3; i++) set.add(format(new Date(d.getFullYear(), d.getMonth() - i, 1), 'yyyy-MM'));
    set.add(format(new Date(d.getFullYear(), d.getMonth() + 1, 1), 'yyyy-MM'));
    return [...set].sort().map(m => ({ value: m, label: format(new Date(`${m}-01T00:00:00`), 'MMMM yyyy') }));
  })();

  return (
    <ModalWrapper onClose={onClose}>
      <div
        className="modal-content ir-modal"
        onClick={e => e.stopPropagation()}
      >
        <div className="modal-header">
          <div className="ir-modal-title">
            <div className="modal-header-icon">
              <PieChart size={20} />
            </div>
            <h2>Income Rules</h2>
          </div>
          <button className="close-btn" onClick={onClose} type="button" title="Close">
            <X size={20} />
          </button>
        </div>

        <div className="modal-body ir-body">
          <p className="am-intro">
            Set budgets from your income automatically. Fixed amounts come off
            the top of each month's income first, then the percentages split
            what is left. Every new payment in the month gets the same split.
            Whatever the percentages leave is yours, unbudgeted.
          </p>

          <div className="am-section ir-section">
            <button type="button" className="ir-switch-row" onClick={toggleEnabled}>
              <div className="ir-switch-text">
                <span className="ir-switch-title">Use income rules</span>
                <span className="ir-switch-detail">
                  {incomeRules.enabled
                    ? 'Budgets for the categories below follow your income whenever the app is open.'
                    : 'Off. Budgets are only what you set by hand.'}
                </span>
              </div>
              <span role="switch" aria-checked={incomeRules.enabled} className={`ir-switch ${incomeRules.enabled ? 'on' : ''}`}>
                <span />
              </span>
            </button>
            {incomeRules.enabled && (
              <div className="ir-start">
                <Calendar size={16} />
                <span>Manage budgets from</span>
                <div className="ir-start-dropdown">
                  <UnifiedDropdown
                    value={incomeRules.startMonth || month}
                    options={startOptions}
                    onChange={(v) => update({ startMonth: v })}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="am-section ir-section">
            <SectionHead icon={DollarSign} title="Income that counts">
              Income in these categories feeds the split. Loan repayments from
              shared expenses never count.
            </SectionHead>
            <NameList
              names={incomeRules.incomeCategories}
              options={categoryOptions}
              onChange={(next) => update({ incomeCategories: next })}
              emptyText="No income categories yet, so nothing is split."
              addLabel="Add an income category"
            />
          </div>

          <div className="am-section ir-section">
            <SectionHead icon={XCircle} title="Payees left out">
              Income from these payees does not count, even in the categories above.
            </SectionHead>
            <NameList
              names={incomeRules.excludedPayees}
              options={payeeOptions}
              onChange={(next) => update({ excludedPayees: next })}
              emptyText="None. Every payee in the categories above counts."
              addLabel="Leave out a payee"
            />
          </div>

          <div className="am-section ir-section">
            <SectionHead icon={Lock} title="Off the top">
              Budgeted in full at the start of each month, before any split.
              &ldquo;Last month&rsquo;s cost&rdquo; suits a bill in another
              currency: it budgets what the category (or one payee in it) cost
              you last month.
            </SectionHead>
            {incomeRules.fixed.length === 0 ? (
              <div className="am-empty">No fixed amounts.</div>
            ) : (
              <div className="ir-rules">
                {incomeRules.fixed.map(f => (
                  <div className="ir-rule" key={f.id}>
                    <div className="ir-rule-line">
                      <div className="am-value">
                        <UnifiedDropdown value={f.category} options={categoryOptions} onChange={(v) => updateRow('fixed', f.id, { category: v })} placeholder="Category" />
                      </div>
                      <button className="am-delete" type="button" title="Remove rule" onClick={() => removeRow('fixed', f.id)}>
                        <Trash2 size={16} />
                      </button>
                    </div>
                    <div className="ir-rule-line">
                      <div className="ir-kind">
                        <UnifiedDropdown
                          value={f.kind || 'amount'}
                          options={[{ value: 'amount', label: 'Fixed amount' }, { value: 'lastMonth', label: 'Last month’s cost' }]}
                          onChange={(v) => updateRow('fixed', f.id, { kind: v })}
                        />
                      </div>
                      {(f.kind || 'amount') === 'amount' ? (
                        <>
                          <CommitInput value={f.amount ?? 0} onCommit={(n) => updateRow('fixed', f.id, { amount: n })} placeholder="0" />
                          <div className="ir-currency">
                            <UnifiedDropdown value={f.currency || baseCurrency} options={currencyOptions} onChange={(v) => updateRow('fixed', f.id, { currency: v })} />
                          </div>
                        </>
                      ) : (
                        <div className="ir-payee">
                          <UnifiedDropdown
                            value={f.payee || ''}
                            options={[{ value: '', label: 'Any payee' }, ...payeeOptions]}
                            onChange={(v) => updateRow('fixed', f.id, { payee: v })}
                            placeholder="Any payee"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <button
              className="am-add-btn"
              type="button"
              onClick={() => update({ fixed: [...incomeRules.fixed, { id: generateId(), category: '', kind: 'amount', amount: 0, currency: baseCurrency, payee: '' }] })}
            >
              <Plus size={16} /> Add fixed amount
            </button>
          </div>

          <div className="am-section ir-section">
            <SectionHead icon={PieChart} title="Split of the rest">
              Percentages of what is left after the fixed amounts. A category can
              have a fixed amount and a percentage; they add up.
            </SectionHead>
            {incomeRules.percent.length === 0 ? (
              <div className="am-empty">No percentages. Everything after the fixed amounts stays yours.</div>
            ) : (
              <div className="am-rows">
                {incomeRules.percent.map(p => (
                  <div className="am-row" key={p.id}>
                    <div className="am-value">
                      <UnifiedDropdown value={p.category} options={categoryOptions} onChange={(v) => updateRow('percent', p.id, { category: v })} placeholder="Category" />
                    </div>
                    <CommitInput value={p.percent ?? 0} onCommit={(n) => updateRow('percent', p.id, { percent: n })} placeholder="0" suffix="%" />
                    <button className="am-delete" type="button" title="Remove rule" onClick={() => removeRow('percent', p.id)}>
                      <Trash2 size={16} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className={`ir-left ${leftPercent < 0 ? 'over' : ''}`}>
              {leftPercent < 0
                ? `The percentages add up to ${percentTotal}%, more than everything left.`
                : `${leftPercent}% stays unbudgeted, for you.`}
            </div>
            <button
              className="am-add-btn"
              type="button"
              onClick={() => update({ percent: [...incomeRules.percent, { id: generateId(), category: '', percent: 0 }] })}
            >
              <Plus size={16} /> Add percentage
            </button>
          </div>

          <div className="am-section ir-section">
            <SectionHead icon={Calendar} title={`${format(new Date(), 'MMMM')} so far`}>
              What these rules make of this month&rsquo;s income, at today&rsquo;s rate.
            </SectionHead>
            {preview.missingRates.length > 0 ? (
              <div className="am-empty">
                Waiting for the exchange rate for {preview.missingRates.join(', ')}.
              </div>
            ) : (
              <div className="ir-preview">
                <div className="ir-preview-row"><span>Income counted ({preview.incomeItems.length})</span><span>{sym}{formatCurrency(preview.income)}</span></div>
                {preview.fixedLines.map(l => (
                  <div className="ir-preview-row sub" key={l.id}>
                    <span>{l.category || 'No category'}, off the top</span>
                    <span>−{sym}{formatCurrency(l.amount)}</span>
                  </div>
                ))}
                <div className="ir-preview-row"><span>Left to split</span><span>{sym}{formatCurrency(preview.pool)}</span></div>
                {preview.percentLines.map(l => (
                  <div className="ir-preview-row sub" key={l.id}>
                    <span>{l.category || 'No category'}, {l.percent}%</span>
                    <span>{sym}{formatCurrency(l.amount)}</span>
                  </div>
                ))}
                <div className="ir-preview-row"><span>Yours, unbudgeted</span><span>{sym}{formatCurrency(preview.unbudgeted)}</span></div>
                <div className="ir-preview-divider" />
                {Object.entries(preview.byCategory).filter(([c]) => c).map(([cat, amt]) => (
                  <div className="ir-preview-row total" key={cat}><span>{cat} budget</span><span>{sym}{formatCurrency(amt)}</span></div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </ModalWrapper>
  );
}
