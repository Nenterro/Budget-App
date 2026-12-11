import { useState, useEffect } from 'react';
import { useData } from '../context/DataContext';
import { useAppearanceSettings, useIncomeRuleSettings } from '../context/SettingsContext';
import { isRuleManaged } from '../utils/incomeRules';
import { formatCurrency, getCurrencySymbol, formatAmountInput } from '../utils/format';
import { X, ArrowRightLeft } from 'lucide-react';
import UnifiedDropdown from './UnifiedDropdown';
import ModalWrapper from './ModalWrapper';

export default function EditBudgetModal({ isOpen, onClose, categoryName, currentAmount, monthStr, budgetData, leftToBudget }) {
  const { budgets, saveBudget } = useData();
  const { baseCurrency } = useAppearanceSettings();
  const { incomeRules } = useIncomeRuleSettings();
  
  const [moveAmount, setMoveAmount] = useState('');
  const [moveDirection, setMoveDirection] = useState('from'); // 'from' or 'to'
  const [targetCategory, setTargetCategory] = useState('READY_TO_ASSIGN');

  // Reset state when opened
  useEffect(() => {
    if (isOpen) {
      setMoveAmount('');
      setTargetCategory('READY_TO_ASSIGN');
      setMoveDirection('from');
    }
  }, [isOpen, categoryName]);

  if (!isOpen) return null;

  // Moving money into or out of a budget the income rules set makes it a
  // manual amount for this month; see src/utils/incomeRules.js.
  const withOverride = (record, existing) => (
    isRuleManaged(incomeRules, record.category, record.month, existing)
      ? { ...record, incomeRule: { manual: true } }
      : record
  );

  const thisRecord = (budgets || []).find(b => b.category === categoryName && b.month === monthStr);
  const ruleManaged = isRuleManaged(incomeRules, categoryName, monthStr, thisRecord);
  const isOverride = ruleManaged && !!thisRecord?.incomeRule?.manual;

  // Clearing the marker makes the rules treat the record as out of date, so
  // they set it again within a moment.
  const handleFollowRule = async () => {
    if (!thisRecord) return;
    await saveBudget({ ...thisRecord, incomeRule: null });
    onClose();
  };

  const handleMoveAmountChange = (e) => {
    const val = formatAmountInput(e.target.value);
    if (!val) {
      setMoveAmount('');
      return;
    }
    
    const rawVal = val.replace(/,/g, '');
    let parsed = parseFloat(rawVal);
    if (isNaN(parsed)) {
      setMoveAmount(val);
      return;
    }
    
    let maxAllowed = Infinity;
    if (moveDirection === 'from') {
      if (targetCategory !== 'READY_TO_ASSIGN') {
        const sourceCat = budgetData.categories.find(c => c.name === targetCategory);
        maxAllowed = sourceCat ? sourceCat.available : 0;
      }
    } else {
      const currentCatData = budgetData.categories.find(c => c.name === categoryName);
      maxAllowed = currentCatData ? currentCatData.available : 0;
    }

    if (maxAllowed < 0) maxAllowed = 0;

    if (maxAllowed !== Infinity && parsed > maxAllowed) {
      setMoveAmount(formatAmountInput(maxAllowed.toString()));
    } else {
      setMoveAmount(val);
    }
  };

  const handleMoveMoney = async () => {
    const amt = parseFloat(String(moveAmount).replace(/,/g, '')) || 0;
    if (amt <= 0 || !targetCategory) return;

    if (targetCategory === 'READY_TO_ASSIGN') {
      let existing = (budgets || []).find(b => b.category === categoryName && b.month === monthStr);
      let newAmount = existing ? existing.amount : 0;
      
      if (moveDirection === 'to') {
        newAmount = newAmount - amt;
      } else {
        newAmount = newAmount + amt;
      }
      
      const record = {
        id: existing ? existing.id : crypto.randomUUID(),
        category: categoryName,
        month: monthStr,
        amount: newAmount,
        rollover: existing ? existing.rollover : true
      };
      
      await saveBudget(withOverride(record, existing));
      onClose();
      return;
    }

    let sourceCat = moveDirection === 'to' ? categoryName : targetCategory;
    let destCat = moveDirection === 'to' ? targetCategory : categoryName;

    let existingSource = (budgets || []).find(b => b.category === sourceCat && b.month === monthStr);
    let existingDest = (budgets || []).find(b => b.category === destCat && b.month === monthStr);

    const sourceRecord = {
      id: existingSource ? existingSource.id : crypto.randomUUID(),
      category: sourceCat,
      month: monthStr,
      amount: (existingSource ? existingSource.amount : 0) - amt,
      rollover: existingSource ? existingSource.rollover : true
    };

    const destRecord = {
      id: existingDest ? existingDest.id : crypto.randomUUID(),
      category: destCat,
      month: monthStr,
      amount: (existingDest ? existingDest.amount : 0) + amt,
      rollover: existingDest ? existingDest.rollover : true
    };

    // Save both
    await saveBudget(withOverride(sourceRecord, existingSource));
    await saveBudget(withOverride(destRecord, existingDest));
    onClose();
  };

  const currentCategoryAmt = parseFloat(String(currentAmount).replace(/,/g, '')) || 0;
  const amt = parseFloat(String(moveAmount).replace(/,/g, '')) || 0;
  let projectedAmount = currentCategoryAmt;
  if (amt > 0 && targetCategory) {
    if (moveDirection === 'from') {
      projectedAmount = currentCategoryAmt + amt;
    } else {
      projectedAmount = currentCategoryAmt - amt;
    }
  }

  // Only show categories that have an assignment for the dropdown
  const otherAssignedCategories = budgetData.categories
    .filter(c => c.name !== categoryName && c.assigned > 0);

  return (
    <ModalWrapper onClose={onClose}>
      <div className="modal-content" onClick={e => e.stopPropagation()} style={{ maxWidth: '400px' }}>
        <div className="modal-header">
          <h2 style={{ margin: 0, fontSize: '20px' }}>Move Funds: {categoryName}</h2>
          <button className="close-btn" onClick={onClose} type="button"><X size={20} /></button>
        </div>
        
        <div className="edit-budget-modal modal-body">

          {ruleManaged && (
            <div style={{ fontSize: '12.5px', lineHeight: 1.5, color: 'var(--text-secondary)', background: 'var(--surface-sunken)', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md)', padding: '10px 12px', marginBottom: '16px' }}>
              {isOverride ? (
                <>
                  You set this budget by hand this month, so your income rules leave it alone.{' '}
                  <button type="button" onClick={handleFollowRule} style={{ background: 'none', border: 'none', padding: 0, color: 'var(--accent-color)', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', fontSize: 'inherit' }}>
                    Follow the rules again
                  </button>
                </>
              ) : (
                'Your income rules set this budget. Moving money here makes it a manual amount for this month, and the rules stop changing it.'
              )}
            </div>
          )}
          
          <div style={{ marginBottom: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '16px', justifyContent: 'center' }}>
              <div style={{ background: 'rgba(255,255,255,0.05)', padding: '12px 24px', borderRadius: '12px', textAlign: 'center' }}>
                <div style={{ fontSize: '11px', textTransform: 'uppercase', color: 'var(--text-muted)', letterSpacing: '0.5px', marginBottom: '4px' }}>Projected Assignment</div>
                <div style={{ fontSize: '24px', fontWeight: '600', color: projectedAmount !== currentCategoryAmt ? 'var(--accent-color)' : 'var(--text-primary)' }}>
                  {getCurrencySymbol(baseCurrency)}{formatCurrency(projectedAmount)}
                </div>
              </div>
            </div>
            
            <div className="move-direction-selector" data-direction={moveDirection}>
              <button 
                type="button"
                onClick={() => { setMoveDirection('from'); setMoveAmount(''); }}
                className={`move-btn ${moveDirection === 'from' ? 'pull-active' : ''}`}
              >
                Pull Funds
              </button>
              <button 
                type="button"
                onClick={() => { setMoveDirection('to'); setMoveAmount(''); }}
                className={`move-btn ${moveDirection === 'to' ? 'send-active' : ''}`}
              >
                Send Funds
              </button>
            </div>

            <div style={{ marginBottom: '16px' }}>
              <UnifiedDropdown
                options={[
                  { label: 'Ready to Assign', value: 'READY_TO_ASSIGN' },
                  ...otherAssignedCategories.map(c => ({ label: c.name, value: c.name }))
                ]}
                value={targetCategory}
                onChange={(val) => { setTargetCategory(val); setMoveAmount(''); }}
                placeholder={moveDirection === 'from' ? "Select Category to pull from" : "Select Category to send to"}
              />
            </div>

            <div style={{ display: 'flex', gap: '8px', marginBottom: '24px' }}>
              <div className="input-with-icon" style={{ flex: 1, background: 'var(--surface-input)', borderRadius: 'var(--radius-lg)', border: '1px solid var(--border-strong)' }}>
                <span className="input-icon" style={{ fontSize: '18px', fontWeight: 500, color: 'var(--text-secondary)' }}>
                  {getCurrencySymbol(baseCurrency)}
                </span>
                <input 
                  type="text" 
                  inputMode="decimal"
                  value={moveAmount} 
                  onChange={handleMoveAmountChange}
                  placeholder="0.00"
                  autoFocus
                  onKeyDown={(e) => e.key === 'Enter' && handleMoveMoney()}
                  style={{ width: '100%', padding: '16px 16px 16px 40px', fontSize: '20px', fontWeight: '600', background: 'transparent', border: 'none', color: 'var(--text-primary)' }}
                />
              </div>
            </div>
            
            <button className="primary-btn" onClick={handleMoveMoney} style={{ width: '100%' }} disabled={!targetCategory || !moveAmount}>
              Confirm Transfer
            </button>
          </div>
          
        </div>
      </div>
    </ModalWrapper>
  );
}
