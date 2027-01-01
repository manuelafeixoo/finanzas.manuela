import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Wallet,
  Plus,
  Pencil,
  Trash2,
  Download,
  Upload,
  RefreshCw,
  LogOut,
  ChevronLeft,
  ChevronRight,
  Printer,
  FileSpreadsheet,
  Tags,
  Scale,
  Receipt,
  CheckCircle2,
  AlertTriangle,
  ArrowUpDown,
} from 'lucide-react';
import { supabase, HOUSEHOLD_ID, hasSupabaseConfig } from './lib/supabase';

const STORAGE_CACHE_PREFIX = 'finanzas_manuela_cache_v1_';

const DEFAULT_SUBCATEGORIES = [
  'Ocio Manuela',
  'Ocio Carlos',
  'Supermercado',
  'Hijas',
  'Mantenimiento',
  'Hogar',
  'Transporte',
  'Salud',
  'Suscripciones',
  'Anual',
];

const CHART_COLORS = [
  '#10b981',
  '#3b82f6',
  '#f59e0b',
  '#ec4899',
  '#8b5cf6',
  '#06b6d4',
  '#ef4444',
  '#84cc16',
  '#f97316',
  '#6366f1',
];

const DEFAULT_MONTH_DATA = () => ({
  income: [],
  expense: [],
  balanceItems: [],
  manualTotals: {
    income: null,
    expense: null,
    balance: null,
  },
  comparison: {
    paperExpense: '',
    paperSavings: '',
    bankExpense: '',
    bankSavings: '',
    bankExpenseManual: false,
    bankSavingsManual: false,
    notes: '',
  },
});

const INITIAL_DATA = {
  subcategories: [...DEFAULT_SUBCATEGORIES],
  months: {},
};

const uid = (prefix = 'id') =>
  `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

const eur = (n) =>
  new Intl.NumberFormat('es-ES', {
    style: 'currency',
    currency: 'EUR',
  }).format(Number(n) || 0);

const currentYm = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
};

const shiftYm = (ym, delta) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, (m || 1) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const formatMonthLabel = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, (m || 1) - 1, 1);
  const txt = d.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' });
  return txt.charAt(0).toUpperCase() + txt.slice(1);
};

const normalizeData = (raw) => {
  const base = raw && typeof raw === 'object' ? raw : {};
  const subcategories =
    Array.isArray(base.subcategories) && base.subcategories.length > 0
      ? base.subcategories
      : [...DEFAULT_SUBCATEGORIES];

  const months = {};
  if (base.months && typeof base.months === 'object') {
    for (const [ym, mData] of Object.entries(base.months)) {
      const def = DEFAULT_MONTH_DATA();
      months[ym] = {
        income: Array.isArray(mData?.income) ? mData.income : [],
        expense: Array.isArray(mData?.expense) ? mData.expense : [],
        balanceItems: Array.isArray(mData?.balanceItems) ? mData.balanceItems : [],
        manualTotals: {
          income: mData?.manualTotals?.income ?? null,
          expense: mData?.manualTotals?.expense ?? null,
          balance: mData?.manualTotals?.balance ?? null,
        },
        comparison: {
          ...def.comparison,
          ...(mData?.comparison || {}),
        },
      };
    }
  }

  return { subcategories, months };
};

const hasAnyAccountingData = (payload) => {
  const months = payload?.months;
  if (!months || typeof months !== 'object') return false;
  return Object.values(months).some((m) => {
    if (!m) return false;
    const hasRows =
      (Array.isArray(m.income) && m.income.length > 0) ||
      (Array.isArray(m.expense) && m.expense.length > 0) ||
      (Array.isArray(m.balanceItems) && m.balanceItems.length > 0);
    const hasManual =
      m.manualTotals?.income != null ||
      m.manualTotals?.expense != null ||
      m.manualTotals?.balance != null;
    const c = m.comparison || {};
    const hasComp = Boolean(
      c.paperExpense || c.paperSavings || c.bankExpense || c.bankSavings || c.notes
    );
    return hasRows || hasManual || hasComp;
  });
};

const csvEscape = (val) => {
  const s = String(val ?? '');
  if (/[;"\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
};

const downloadCsv = (filename, lines) => {
  const bom = '\uFEFF';
  const blob = new Blob([bom + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
};

export default function App() {
  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  const [data, setData] = useState(INITIAL_DATA);
  const [selectedMonth, setSelectedMonth] = useState(currentYm);
  const [activeTab, setActiveTab] = useState('monthly'); // monthly | comparison | subcategories | export

  const [syncStatus, setSyncStatus] = useState('idle'); // idle | syncing | synced | error
  const [syncMessage, setSyncMessage] = useState('');

  // Quick add forms
  const [incomeForm, setIncomeForm] = useState({ concept: '', day: '1', qty: '1', total: '' });
  const [expenseForm, setExpenseForm] = useState({
    concept: '',
    subcategory: DEFAULT_SUBCATEGORIES[0],
    day: '1',
    qty: '1',
    total: '',
  });
  const [balanceForm, setBalanceForm] = useState({ concept: '', day: '1', qty: '1', total: '' });

  const [expenseFilterSub, setExpenseFilterSub] = useState('ALL');
  const [editingRow, setEditingRow] = useState(null);

  // Subcategories management
  const [newSubName, setNewSubName] = useState('');
  const [editingSubIdx, setEditingSubIdx] = useState(null);
  const [editingSubValue, setEditingSubValue] = useState('');

  // Export modes, range & sorting
  const [exportMode, setExportMode] = useState('monthly'); // monthly | comparison | range
  const [exportMonth, setExportMonth] = useState(currentYm);
  const [rangeStart, setRangeStart] = useState(() => `${currentYm().slice(0, 4)}-01-01`);
  const [rangeEnd, setRangeEnd] = useState(() => `${currentYm()}-31`);
  const [reportSortBy, setReportSortBy] = useState('date'); // date | section | subcategory | concept
  const [reportSortDir, setReportSortDir] = useState('asc'); // asc | desc

  const fileInputRef = useRef(null);
  const saveTimerRef = useRef(null);
  const skipNextRemoteSaveRef = useRef(false);
  const hasLoadedRemoteRef = useRef(false);
  const lastRemoteUpdatedAtRef = useRef(null);

  // Auth listener
  useEffect(() => {
    if (!hasSupabaseConfig || !supabase) {
      setAuthLoading(false);
      return;
    }

    let mounted = true;
    supabase.auth.getSession().then(({ data: res }) => {
      if (!mounted) return;
      setSession(res.session || null);
      setAuthLoading(false);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession || null);
      if (!nextSession) {
        hasLoadedRemoteRef.current = false;
        lastRemoteUpdatedAtRef.current = null;
        setData(INITIAL_DATA);
        setSyncStatus('idle');
      }
    });

    return () => {
      mounted = false;
      listener?.subscription?.unsubscribe();
    };
  }, []);

  const cacheKey = session?.user?.id ? `${STORAGE_CACHE_PREFIX}${session.user.id}` : null;

  const loadFromSupabase = async (currentSession) => {
    if (!supabase || !currentSession?.user) return;
    setSyncStatus('syncing');
    setSyncMessage('');

    try {
      const { data: row, error } = await supabase
        .from('household_accounting')
        .select('data, updated_at')
        .eq('household_id', HOUSEHOLD_ID)
        .maybeSingle();

      if (error) throw error;

      hasLoadedRemoteRef.current = true;
      lastRemoteUpdatedAtRef.current = row?.updated_at || null;

      skipNextRemoteSaveRef.current = true;
      if (row?.data) {
        const normalized = normalizeData(row.data);
        setData(normalized);
        if (cacheKey) {
          localStorage.setItem(cacheKey, JSON.stringify(normalized));
        }
      } else {
        const normalized = normalizeData(INITIAL_DATA);
        setData(normalized);
      }
      setSyncStatus('synced');
    } catch (err) {
      hasLoadedRemoteRef.current = false;
      setSyncStatus('error');
      setSyncMessage(err?.message || 'Error al cargar desde Supabase');
    }
  };

  const pushToSupabase = async (payloadData, { allowEmptyOverwrite = false } = {}) => {
    if (!supabase || !session?.user) return;

    if (!hasLoadedRemoteRef.current) {
      setSyncStatus('error');
      setSyncMessage('Espera a que termine la carga inicial desde Supabase antes de guardar.');
      return;
    }

    if (!allowEmptyOverwrite && !hasAnyAccountingData(payloadData)) {
      const ok = window.confirm(
        'Los datos actuales están vacíos. ¿Seguro que quieres sobrescribir la nube con un estado vacío?'
      );
      if (!ok) return;
    }

    setSyncStatus('syncing');
    setSyncMessage('');

    try {
      const nextUpdatedAt = new Date().toISOString();
      const { error } = await supabase
        .from('household_accounting')
        .upsert(
          {
            household_id: HOUSEHOLD_ID,
            data: payloadData,
            updated_at: nextUpdatedAt,
            updated_by: session.user.id,
          },
          { onConflict: 'household_id' }
        );

      if (error) throw error;
      lastRemoteUpdatedAtRef.current = nextUpdatedAt;
      setSyncStatus('synced');
    } catch (err) {
      setSyncStatus('error');
      setSyncMessage(err?.message || 'Error al guardar en Supabase');
    }
  };

  // Load cached data & fetch remote + realtime subscription
  useEffect(() => {
    if (!session?.user || !cacheKey) return;

    hasLoadedRemoteRef.current = false;
    lastRemoteUpdatedAtRef.current = null;

    try {
      const cached = localStorage.getItem(cacheKey);
      if (cached) {
        skipNextRemoteSaveRef.current = true;
        setData(normalizeData(JSON.parse(cached)));
      }
    } catch (_) {}

    loadFromSupabase(session);

    if (!supabase) return;
    const channel = supabase
      .channel(`household_accounting_${HOUSEHOLD_ID}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'household_accounting',
          filter: `household_id=eq.${HOUSEHOLD_ID}`,
        },
        (payload) => {
          const nextRaw = payload.new?.data;
          if (!nextRaw) return;
          const normalized = normalizeData(nextRaw);

          if (!hasAnyAccountingData(normalized)) {
            return;
          }

          hasLoadedRemoteRef.current = true;
          lastRemoteUpdatedAtRef.current = payload.new?.updated_at || null;
          skipNextRemoteSaveRef.current = true;
          setData(normalized);
          try {
            localStorage.setItem(cacheKey, JSON.stringify(normalized));
          } catch (_) {}
          setSyncStatus('synced');
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [session?.user?.id, cacheKey]);

  // Debounced cache + Supabase sync on data change
  useEffect(() => {
    if (!session?.user || !cacheKey) return;

    try {
      localStorage.setItem(cacheKey, JSON.stringify(data));
    } catch (_) {}

    if (skipNextRemoteSaveRef.current) {
      skipNextRemoteSaveRef.current = false;
      return;
    }

    if (!hasLoadedRemoteRef.current) {
      return;
    }

    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      pushToSupabase(data);
    }, 450);

    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [data, session?.user?.id, cacheKey]);

  const monthObj = useMemo(() => {
    const def = DEFAULT_MONTH_DATA();
    const raw = data.months?.[selectedMonth];
    if (!raw) return def;
    return {
      ...def,
      ...raw,
      manualTotals: { ...def.manualTotals, ...(raw.manualTotals || {}) },
      comparison: { ...def.comparison, ...(raw.comparison || {}) },
    };
  }, [data.months, selectedMonth]);

  const updateMonth = (updater) => {
    setData((prev) => {
      const def = DEFAULT_MONTH_DATA();
      const current = prev.months?.[selectedMonth] || def;
      const merged = {
        ...def,
        ...current,
        manualTotals: { ...def.manualTotals, ...(current.manualTotals || {}) },
        comparison: { ...def.comparison, ...(current.comparison || {}) },
      };
      const nextMonth = typeof updater === 'function' ? updater(merged) : updater;
      return {
        ...prev,
        months: {
          ...(prev.months || {}),
          [selectedMonth]: nextMonth,
        },
      };
    });
  };

  const calcIncome = useMemo(
    () => monthObj.income.reduce((s, r) => s + (Number(r.total) || 0), 0),
    [monthObj.income]
  );
  const calcExpense = useMemo(
    () => monthObj.expense.reduce((s, r) => s + (Number(r.total) || 0), 0),
    [monthObj.expense]
  );
  const calcBalance = calcIncome - calcExpense;

  const totalIncome =
    monthObj.manualTotals.income !== null && monthObj.manualTotals.income !== ''
      ? Number(monthObj.manualTotals.income)
      : calcIncome;
  const totalExpense =
    monthObj.manualTotals.expense !== null && monthObj.manualTotals.expense !== ''
      ? Number(monthObj.manualTotals.expense)
      : calcExpense;
  const totalBalance =
    monthObj.manualTotals.balance !== null && monthObj.manualTotals.balance !== ''
      ? Number(monthObj.manualTotals.balance)
      : calcBalance;

  const handleLogin = async (e) => {
    e.preventDefault();
    if (!supabase) return;
    setAuthBusy(true);
    setAuthError('');
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) throw error;
    } catch (err) {
      setAuthError(err?.message || 'No se pudo iniciar sesión');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    hasLoadedRemoteRef.current = false;
    lastRemoteUpdatedAtRef.current = null;
    if (cacheKey) {
      try {
        localStorage.removeItem(cacheKey);
      } catch (_) {}
    }
    if (supabase) {
      await supabase.auth.signOut();
    }
  };

  const addItem = (section, form, resetForm) => {
    const totalNum = parseFloat(String(form.total).replace(',', '.'));
    if (!form.concept.trim() || Number.isNaN(totalNum)) return;
    const dayNum = Math.min(31, Math.max(1, parseInt(form.day, 10) || 1));
    const qtyNum = Math.max(1, parseFloat(String(form.qty).replace(',', '.')) || 1);

    const row = {
      id: uid('row'),
      concept: form.concept.trim(),
      day: dayNum,
      qty: qtyNum,
      total: totalNum,
      ...(section === 'expense'
        ? { subcategory: form.subcategory || data.subcategories[0] || 'Hogar' }
        : {}),
    };

    updateMonth((m) => ({
      ...m,
      [section]: [...m[section], row],
    }));
    resetForm();
  };

  const deleteItem = (section, id) => {
    updateMonth((m) => ({
      ...m,
      [section]: m[section].filter((r) => r.id !== id),
    }));
  };

  const startEditItem = (section, row) => {
    setEditingRow({
      section,
      id: row.id,
      concept: row.concept,
      subcategory: row.subcategory || data.subcategories[0] || 'Hogar',
      day: String(row.day || 1),
      qty: String(row.qty || 1),
      total: String(row.total ?? ''),
    });
  };

  const saveEditItem = (e) => {
    e.preventDefault();
    if (!editingRow) return;
    const totalNum = parseFloat(String(editingRow.total).replace(',', '.'));
    if (!editingRow.concept.trim() || Number.isNaN(totalNum)) return;

    updateMonth((m) => ({
      ...m,
      [editingRow.section]: m[editingRow.section].map((r) =>
        r.id === editingRow.id
          ? {
              ...r,
              concept: editingRow.concept.trim(),
              day: Math.min(31, Math.max(1, parseInt(editingRow.day, 10) || 1)),
              qty: Math.max(1, parseFloat(String(editingRow.qty).replace(',', '.')) || 1),
              total: totalNum,
              ...(editingRow.section === 'expense' ? { subcategory: editingRow.subcategory } : {}),
            }
          : r
      ),
    }));
    setEditingRow(null);
  };

  const adjustManualTotal = (key) => {
    const currentVal =
      key === 'income' ? totalIncome : key === 'expense' ? totalExpense : totalBalance;
    const input = window.prompt(
      `Ajuste manual para ${
        key === 'income' ? 'Total Ingresos' : key === 'expense' ? 'Total Gastos' : 'Saldo del mes'
      } (€). Déjalo vacío para volver al cálculo automático:`,
      String(currentVal)
    );
    if (input === null) return;
    const trimmed = input.trim();
    updateMonth((m) => ({
      ...m,
      manualTotals: {
        ...m.manualTotals,
        [key]: trimmed === '' ? null : parseFloat(trimmed.replace(',', '.')) || 0,
      },
    }));
  };

  const resetManualTotal = (key) => {
    updateMonth((m) => ({
      ...m,
      manualTotals: {
        ...m.manualTotals,
        [key]: null,
      },
    }));
  };

  // Subcategories CRUD
  const handleAddSubcategory = (e) => {
    e.preventDefault();
    const name = newSubName.trim();
    if (!name || data.subcategories.includes(name)) return;
    setData((prev) => ({
      ...prev,
      subcategories: [...prev.subcategories, name],
    }));
    setNewSubName('');
  };

  const handleSaveSubcategory = (idx) => {
    const nextName = editingSubValue.trim();
    if (!nextName) return;
    const oldName = data.subcategories[idx];
    setData((prev) => {
      const nextSubs = prev.subcategories.map((s, i) => (i === idx ? nextName : s));
      const nextMonths = {};
      for (const [ym, m] of Object.entries(prev.months || {})) {
        nextMonths[ym] = {
          ...m,
          expense: (m.expense || []).map((r) =>
            r.subcategory === oldName ? { ...r, subcategory: nextName } : r
          ),
        };
      }
      return { subcategories: nextSubs, months: nextMonths };
    });
    setEditingSubIdx(null);
    setEditingSubValue('');
  };

  const handleDeleteSubcategory = (idx) => {
    const target = data.subcategories[idx];
    if (!window.confirm(`¿Eliminar el subapartado "${target}"?`)) return;
    setData((prev) => ({
      ...prev,
      subcategories: prev.subcategories.filter((_, i) => i !== idx),
    }));
  };

  // Backup Export / Import JSON
  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `finanzas-manuela-${selectedMonth}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!window.confirm('¿Sobrescribir los datos actuales con esta copia de seguridad JSON?')) {
          return;
        }
        setData(normalizeData(parsed));
      } catch (_) {
        alert('El archivo JSON no es válido.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  // Comparison rows (Gasto Banco = Gasto App + (Ahorro App - Ahorro Banco))
  const comparisonRows = useMemo(() => {
    const keys = Array.from(new Set([...Object.keys(data.months || {}), selectedMonth])).sort();
    return keys.map((ym) => {
      const m = data.months?.[ym] || DEFAULT_MONTH_DATA();
      const inc = (m.income || []).reduce((s, r) => s + (Number(r.total) || 0), 0);
      const exp = (m.expense || []).reduce((s, r) => s + (Number(r.total) || 0), 0);
      const sav = inc - exp;

      const comp = m.comparison || DEFAULT_MONTH_DATA().comparison;
      const appExp = comp.bankExpenseManual
        ? parseFloat(String(comp.bankExpense || '0').replace(',', '.')) || 0
        : exp;
      const appSav = comp.bankSavingsManual
        ? parseFloat(String(comp.bankSavings || '0').replace(',', '.')) || 0
        : sav;
      const bankSav = parseFloat(String(comp.paperSavings || '0').replace(',', '.')) || 0;
      const bankExp = appExp + (appSav - bankSav);

      return {
        ym,
        bankExp,
        appExp,
        diffExp: bankExp - appExp,
        bankSav,
        appSav,
        diffSav: bankSav - appSav,
        notes: comp.notes || '',
      };
    });
  }, [data.months, selectedMonth]);

  const currentComparisonRow = useMemo(
    () =>
      comparisonRows.find((r) => r.ym === selectedMonth) || {
        ym: selectedMonth,
        bankExp: 0,
        appExp: calcExpense,
        diffExp: 0,
        bankSav: 0,
        appSav: calcBalance,
        diffSav: 0,
        notes: '',
      },
    [comparisonRows, selectedMonth, calcExpense, calcBalance]
  );

  // Available months for monthly export selector
  const availableMonths = useMemo(() => {
    const keys = Array.from(new Set([...Object.keys(data.months || {}), selectedMonth]))
      .sort()
      .reverse();
    return keys;
  }, [data.months, selectedMonth]);

  // Monthly export dataset
  const monthlyReport = useMemo(() => {
    const def = DEFAULT_MONTH_DATA();
    const raw = data.months?.[exportMonth];
    const m = raw
      ? {
          ...def,
          ...raw,
          manualTotals: { ...def.manualTotals, ...(raw.manualTotals || {}) },
          comparison: { ...def.comparison, ...(raw.comparison || {}) },
        }
      : def;

    const incCalc = (m.income || []).reduce((s, r) => s + (Number(r.total) || 0), 0);
    const expCalc = (m.expense || []).reduce((s, r) => s + (Number(r.total) || 0), 0);
    const balCalc = incCalc - expCalc;

    const incTotal =
      m.manualTotals.income !== null && m.manualTotals.income !== ''
        ? Number(m.manualTotals.income)
        : incCalc;
    const expTotal =
      m.manualTotals.expense !== null && m.manualTotals.expense !== ''
        ? Number(m.manualTotals.expense)
        : expCalc;
    const balTotal =
      m.manualTotals.balance !== null && m.manualTotals.balance !== ''
        ? Number(m.manualTotals.balance)
        : balCalc;

    const subMap = {};
    for (const r of m.expense || []) {
      const sub = r.subcategory || 'Sin subapartado';
      subMap[sub] = (subMap[sub] || 0) + (Number(r.total) || 0);
    }
    const bySubcategory = Object.entries(subMap)
      .map(([name, total]) => ({ name, total }))
      .sort((a, b) => b.total - a.total);

    const compRow = comparisonRows.find((c) => c.ym === exportMonth) || {
      ym: exportMonth,
      bankExp: 0,
      appExp: expCalc,
      diffExp: 0,
      bankSav: 0,
      appSav: balCalc,
      diffSav: 0,
      notes: '',
    };

    return {
      month: m,
      incTotal,
      expTotal,
      balTotal,
      bySubcategory,
      compRow,
    };
  }, [data.months, exportMonth, comparisonRows]);

  // Report rows for selected date range
  const rawReportRows = useMemo(() => {
    const rows = [];
    const monthsEntries = Object.entries(data.months || {}).sort(([a], [b]) => a.localeCompare(b));

    for (const [ym, m] of monthsEntries) {
      const padDay = (d) => String(Math.min(31, Math.max(1, parseInt(d, 10) || 1))).padStart(2, '0');

      for (const r of m.income || []) {
        const date = `${ym}-${padDay(r.day)}`;
        if (date >= rangeStart && date <= rangeEnd) {
          rows.push({
            id: r.id,
            date,
            section: 'Ingreso',
            subcategory: '-',
            concept: r.concept,
            qty: Number(r.qty) || 1,
            total: Number(r.total) || 0,
          });
        }
      }
      for (const r of m.expense || []) {
        const date = `${ym}-${padDay(r.day)}`;
        if (date >= rangeStart && date <= rangeEnd) {
          rows.push({
            id: r.id,
            date,
            section: 'Gasto',
            subcategory: r.subcategory || 'Sin subapartado',
            concept: r.concept,
            qty: Number(r.qty) || 1,
            total: Number(r.total) || 0,
          });
        }
      }
      for (const r of m.balanceItems || []) {
        const date = `${ym}-${padDay(r.day)}`;
        if (date >= rangeStart && date <= rangeEnd) {
          rows.push({
            id: r.id,
            date,
            section: 'Saldo',
            subcategory: '-',
            concept: r.concept,
            qty: Number(r.qty) || 1,
            total: Number(r.total) || 0,
          });
        }
      }
    }
    return rows;
  }, [data.months, rangeStart, rangeEnd]);

  // Sorted report rows before export
  const sortedReportRows = useMemo(() => {
    const list = [...rawReportRows];
    list.sort((a, b) => {
      let cmp = 0;
      if (reportSortBy === 'date') {
        cmp = a.date.localeCompare(b.date);
      } else if (reportSortBy === 'section') {
        cmp = a.section.localeCompare(b.section, 'es', { sensitivity: 'base' });
      } else if (reportSortBy === 'subcategory') {
        cmp = a.subcategory.localeCompare(b.subcategory, 'es', { sensitivity: 'base' });
      } else {
        cmp = a.concept.localeCompare(b.concept, 'es', { sensitivity: 'base' });
      }
      if (cmp === 0) cmp = a.date.localeCompare(b.date);
      return reportSortDir === 'asc' ? cmp : -cmp;
    });
    return list;
  }, [rawReportRows, reportSortBy, reportSortDir]);

  // Totals by section & subcategory for range report
  const reportTotals = useMemo(() => {
    const bySection = { Ingreso: 0, Gasto: 0, Saldo: 0 };
    const subMap = {};

    for (const r of sortedReportRows) {
      bySection[r.section] = (bySection[r.section] || 0) + (Number(r.total) || 0);
      if (r.section === 'Gasto') {
        const key = r.subcategory || 'Sin subapartado';
        subMap[key] = (subMap[key] || 0) + (Number(r.total) || 0);
      }
    }

    const bySubcategory = Object.entries(subMap)
      .map(([name, total]) => ({ name, total }))
      .sort((a, b) => b.total - a.total);

    return {
      bySection,
      net: (bySection.Ingreso || 0) - (bySection.Gasto || 0),
      bySubcategory,
    };
  }, [sortedReportRows]);

  // Export CSV handlers per mode
  const handleExportMonthlyCsv = () => {
    const lines = [];
    lines.push(['CONTABILIDAD MENSUAL', exportMonth].map(csvEscape).join(';'));
    lines.push(['Total Ingresos', 'Total Gastos', 'Saldo del mes'].map(csvEscape).join(';'));
    lines.push(
      [
        monthlyReport.incTotal.toFixed(2).replace('.', ','),
        monthlyReport.expTotal.toFixed(2).replace('.', ','),
        monthlyReport.balTotal.toFixed(2).replace('.', ','),
      ]
        .map(csvEscape)
        .join(';')
    );
    lines.push('');
    lines.push(['Apartado', 'Subapartado', 'Concepto', 'Día', 'Cant.', 'Total'].map(csvEscape).join(';'));

    for (const r of monthlyReport.month.income || []) {
      lines.push(
        ['Ingreso', '-', r.concept, r.day, r.qty, Number(r.total).toFixed(2).replace('.', ',')]
          .map(csvEscape)
          .join(';')
      );
    }
    for (const r of monthlyReport.month.expense || []) {
      lines.push(
        ['Gasto', r.subcategory || '-', r.concept, r.day, r.qty, Number(r.total).toFixed(2).replace('.', ',')]
          .map(csvEscape)
          .join(';')
      );
    }
    for (const r of monthlyReport.month.balanceItems || []) {
      lines.push(
        ['Saldo', '-', r.concept, r.day, r.qty, Number(r.total).toFixed(2).replace('.', ',')]
          .map(csvEscape)
          .join(';')
      );
    }

    lines.push('');
    lines.push(['COMPARATIVA BANCO VS APP', exportMonth].map(csvEscape).join(';'));
    lines.push(
      ['Gasto Banco', 'Gasto App', 'Dif. Gasto', 'Ahorro Banco', 'Ahorro App', 'Dif. Ahorro', 'Notas']
        .map(csvEscape)
        .join(';')
    );
    const c = monthlyReport.compRow;
    lines.push(
      [
        c.bankExp.toFixed(2).replace('.', ','),
        c.appExp.toFixed(2).replace('.', ','),
        c.diffExp.toFixed(2).replace('.', ','),
        c.bankSav.toFixed(2).replace('.', ','),
        c.appSav.toFixed(2).replace('.', ','),
        c.diffSav.toFixed(2).replace('.', ','),
        c.notes,
      ]
        .map(csvEscape)
        .join(';')
    );

    downloadCsv(`contabilidad-mensual-${exportMonth}.csv`, lines);
  };

  const handleExportComparisonCsv = () => {
    const lines = [];
    lines.push(
      ['Mes', 'Gasto Banco', 'Gasto App', 'Dif. Gasto', 'Ahorro Banco', 'Ahorro App', 'Dif. Ahorro', 'Notas']
        .map(csvEscape)
        .join(';')
    );
    for (const row of comparisonRows) {
      lines.push(
        [
          row.ym,
          row.bankExp.toFixed(2).replace('.', ','),
          row.appExp.toFixed(2).replace('.', ','),
          row.diffExp.toFixed(2).replace('.', ','),
          row.bankSav.toFixed(2).replace('.', ','),
          row.appSav.toFixed(2).replace('.', ','),
          row.diffSav.toFixed(2).replace('.', ','),
          row.notes,
        ]
          .map(csvEscape)
          .join(';')
      );
    }
    downloadCsv(`comparativa-banco-vs-app.csv`, lines);
  };

  const handleExportRangeCsv = () => {
    const lines = [];
    lines.push(['Fecha', 'Apartado', 'Subapartado', 'Concepto', 'Cant.', 'Total'].map(csvEscape).join(';'));

    for (const r of sortedReportRows) {
      lines.push(
        [
          r.date,
          r.section,
          r.subcategory,
          r.concept,
          String(r.qty).replace('.', ','),
          Number(r.total).toFixed(2).replace('.', ','),
        ]
          .map(csvEscape)
          .join(';')
      );
    }

    lines.push('');
    lines.push(['RESUMEN POR APARTADO', 'Total'].map(csvEscape).join(';'));
    for (const [sec, val] of Object.entries(reportTotals.bySection)) {
      lines.push([sec, Number(val).toFixed(2).replace('.', ',')].map(csvEscape).join(';'));
    }

    lines.push('');
    lines.push(['RESUMEN POR SUBAPARTADO (GASTOS)', 'Total'].map(csvEscape).join(';'));
    for (const item of reportTotals.bySubcategory) {
      lines.push([item.name, Number(item.total).toFixed(2).replace('.', ',')].map(csvEscape).join(';'));
    }

    downloadCsv(`informe-contable-${rangeStart}-a-${rangeEnd}.csv`, lines);
  };

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-600 text-sm">
        Cargando sesión...
      </div>
    );
  }

  if (!hasSupabaseConfig || !session) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
        <form
          onSubmit={handleLogin}
          className="w-full max-w-sm rounded-2xl bg-white border border-slate-200 p-6 space-y-4 shadow-sm"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center">
              <Wallet className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-bold text-lg">Contabilidad del Hogar</h1>
              <p className="text-xs text-slate-500">Acceso privado · finanzas.manuela</p>
            </div>
          </div>

          {!hasSupabaseConfig && (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-xl p-3">
              Falta configurar las variables de Supabase en el entorno.
            </p>
          )}

          {authError && (
            <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-3">
              {authError}
            </p>
          )}

          <div className="space-y-3 text-sm">
            <div>
              <label className="block text-xs text-slate-500 mb-1">Correo electrónico</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="manuelafeixoo@gmail.com"
                className="w-full px-3 py-2 rounded-xl border border-slate-300"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Contraseña</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={authBusy || !hasSupabaseConfig}
            className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-semibold"
          >
            {authBusy ? 'Entrando...' : 'Iniciar sesión'}
          </button>
        </form>
      </div>
    );
  }

  const filteredExpenses =
    expenseFilterSub === 'ALL'
      ? monthObj.expense
      : monthObj.expense.filter((r) => r.subcategory === expenseFilterSub);

  const maxSubTotal = Math.max(
    1,
    ...(reportTotals.bySubcategory.map((x) => x.total) || [1])
  );

  const maxIncExpRange = Math.max(
    1,
    Number(reportTotals.bySection.Ingreso || 0),
    Number(reportTotals.bySection.Gasto || 0)
  );

  const maxCompVal = Math.max(
    1,
    ...comparisonRows.flatMap((r) => [r.bankExp, r.appExp, r.bankSav, r.appSav])
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-12">
      {/* Header */}
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-slate-200 print:hidden">
        <div className="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center">
              <Wallet className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-bold text-base leading-tight">Contabilidad del Hogar</h1>
              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-500">{session.user.email}</span>
                {syncStatus === 'synced' && (
                  <span className="inline-flex items-center gap-1 text-emerald-600 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Sincronizado
                  </span>
                )}
                {syncStatus === 'syncing' && (
                  <span className="text-slate-500">Sincronizando...</span>
                )}
                {syncStatus === 'error' && (
                  <span
                    className="inline-flex items-center gap-1 text-rose-600 font-medium"
                    title={syncMessage}
                  >
                    <AlertTriangle className="w-3.5 h-3.5" /> Error de sincronización
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center rounded-xl border border-slate-200 bg-slate-50 px-1 py-0.5">
              <button
                type="button"
                onClick={() => setSelectedMonth((m) => shiftYm(m, -1))}
                className="p-1.5 rounded-lg hover:bg-white"
                title="Mes anterior"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-2.5 text-sm font-semibold min-w-[92px] text-center">
                {selectedMonth}
              </span>
              <button
                type="button"
                onClick={() => setSelectedMonth((m) => shiftYm(m, 1))}
                className="p-1.5 rounded-lg hover:bg-white"
                title="Mes siguiente"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={handleExportJson}
              className="p-2 rounded-xl border border-slate-200 hover:bg-slate-100"
              title="Exportar respaldo JSON"
            >
              <Download className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="p-2 rounded-xl border border-slate-200 hover:bg-slate-100"
              title="Importar respaldo JSON"
            >
              <Upload className="w-4 h-4" />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleImportJson}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => loadFromSupabase(session)}
              className="p-2 rounded-xl border border-slate-200 hover:bg-slate-100"
              title="Forzar sincronización (leer de la nube)"
            >
              <RefreshCw className={`w-4 h-4 ${syncStatus === 'syncing' ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="px-3 py-2 rounded-xl border border-slate-200 hover:bg-slate-100 text-xs font-medium flex items-center gap-1.5"
            >
              <LogOut className="w-4 h-4" /> Salir
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="max-w-6xl mx-auto px-4 pb-3 flex flex-wrap gap-2">
          {[
            { id: 'monthly', label: 'Contabilidad mensual', icon: Receipt },
            { id: 'comparison', label: 'Comparativa Banco vs App', icon: Scale },
            { id: 'subcategories', label: 'Subapartados de Gastos', icon: Tags },
            { id: 'export', label: 'Exportar (CSV / PDF)', icon: FileSpreadsheet },
          ].map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setActiveTab(t.id);
                  if (t.id === 'export') setExportMonth(selectedMonth);
                }}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                  active
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-4 h-4" />
                {t.label}
              </button>
            );
          })}
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 pt-6 space-y-6">
        {/* TAB 1: MONTHLY ACCOUNTING */}
        {activeTab === 'monthly' && (
          <>
            {/* KPIs */}
            <section className="grid grid-cols-1 md:grid-cols-3 gap-4 print:hidden">
              <div className="rounded-2xl bg-white border border-slate-200 p-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500">
                    Total Ingresos ({formatMonthLabel(selectedMonth)})
                  </span>
                  <div className="flex items-center gap-2">
                    {monthObj.manualTotals.income !== null && (
                      <button
                        type="button"
                        onClick={() => resetManualTotal('income')}
                        className="text-slate-400 hover:text-slate-700 underline"
                      >
                        Auto
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => adjustManualTotal('income')}
                      className="text-emerald-600 font-medium hover:underline"
                    >
                      Ajustar
                    </button>
                  </div>
                </div>
                <p className="text-2xl font-bold text-emerald-600 mt-1">{eur(totalIncome)}</p>
              </div>

              <div className="rounded-2xl bg-white border border-slate-200 p-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500">
                    Total Gastos ({formatMonthLabel(selectedMonth)})
                  </span>
                  <div className="flex items-center gap-2">
                    {monthObj.manualTotals.expense !== null && (
                      <button
                        type="button"
                        onClick={() => resetManualTotal('expense')}
                        className="text-slate-400 hover:text-slate-700 underline"
                      >
                        Auto
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => adjustManualTotal('expense')}
                      className="text-rose-600 font-medium hover:underline"
                    >
                      Ajustar
                    </button>
                  </div>
                </div>
                <p className="text-2xl font-bold text-rose-600 mt-1">{eur(totalExpense)}</p>
              </div>

              <div className="rounded-2xl bg-white border border-slate-200 p-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500">Saldo del mes (Ingresos - Gastos)</span>
                  <div className="flex items-center gap-2">
                    {monthObj.manualTotals.balance !== null && (
                      <button
                        type="button"
                        onClick={() => resetManualTotal('balance')}
                        className="text-slate-400 hover:text-slate-700 underline"
                      >
                        Auto
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => adjustManualTotal('balance')}
                      className="text-indigo-600 font-medium hover:underline"
                    >
                      Ajustar
                    </button>
                  </div>
                </div>
                <p className="text-2xl font-bold text-indigo-600 mt-1">{eur(totalBalance)}</p>
                <p className="text-[11px] text-slate-400 mt-0.5">Sin arrastre del mes anterior</p>
              </div>
            </section>

            {/* 1. Ingresos */}
            <section className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4">
              <h2 className="font-bold text-emerald-700">1. Ingresos</h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  addItem('income', incomeForm, () =>
                    setIncomeForm({ concept: '', day: '1', qty: '1', total: '' })
                  );
                }}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2"
              >
                <input
                  type="text"
                  required
                  value={incomeForm.concept}
                  onChange={(e) => setIncomeForm((f) => ({ ...f, concept: e.target.value }))}
                  placeholder="Concepto"
                  className="sm:col-span-6 px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
                <input
                  type="number"
                  min="1"
                  max="31"
                  value={incomeForm.day}
                  onChange={(e) => setIncomeForm((f) => ({ ...f, day: e.target.value }))}
                  className="sm:col-span-2 px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
                <input
                  type="number"
                  min="1"
                  step="any"
                  value={incomeForm.qty}
                  onChange={(e) => setIncomeForm((f) => ({ ...f, qty: e.target.value }))}
                  className="sm:col-span-1 px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
                <input
                  type="number"
                  step="0.01"
                  required
                  value={incomeForm.total}
                  onChange={(e) => setIncomeForm((f) => ({ ...f, total: e.target.value }))}
                  placeholder="Total (€)"
                  className="sm:col-span-2 px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
                <button
                  type="submit"
                  className="sm:col-span-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center py-2"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </form>

              <div className="divide-y divide-slate-100 text-sm">
                {monthObj.income.map((r) => (
                  <div key={r.id} className="py-2.5 flex items-center justify-between gap-3">
                    <span className="font-medium">{r.concept}</span>
                    <div className="flex items-center gap-6">
                      <span className="text-slate-400 text-xs">{r.day}</span>
                      <span className="text-slate-500 text-xs">{r.qty}</span>
                      <span className="font-bold min-w-[90px] text-right">{eur(r.total)}</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => startEditItem('income', r)}
                          className="p-1 text-slate-400 hover:text-slate-700"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteItem('income', r.id)}
                          className="p-1 text-rose-400 hover:text-rose-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* 2. Gastos */}
            <section className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-bold text-rose-600">2. Gastos</h2>
                <select
                  value={expenseFilterSub}
                  onChange={(e) => setExpenseFilterSub(e.target.value)}
                  className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs bg-white"
                >
                  <option value="ALL">Todos los subapartados</option>
                  {data.subcategories.map((sub) => (
                    <option key={sub} value={sub}>
                      {sub}
                    </option>
                  ))}
                </select>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  addItem('expense', expenseForm, () =>
                    setExpenseForm((f) => ({ ...f, concept: '', day: '1', qty: '1', total: '' }))
                  );
                }}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2"
              >
                <input
                  type="text"
                  required
                  value={expenseForm.concept}
                  onChange={(e) => setExpenseForm((f) => ({ ...f, concept: e.target.value }))}
                  placeholder="Concepto"
                  className="sm:col-span-4 px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
                <select
                  value={expenseForm.subcategory}
                  onChange={(e) => setExpenseForm((f) => ({ ...f, subcategory: e.target.value }))}
                  className="sm:col-span-3 px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                >
                  {data.subcategories.map((sub) => (
                    <option key={sub} value={sub}>
                      {sub}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min="1"
                  max="31"
                  value={expenseForm.day}
                  onChange={(e) => setExpenseForm((f) => ({ ...f, day: e.target.value }))}
                  className="sm:col-span-1 px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
                <input
                  type="number"
                  min="1"
                  step="any"
                  value={expenseForm.qty}
                  onChange={(e) => setExpenseForm((f) => ({ ...f, qty: e.target.value }))}
                  className="sm:col-span-1 px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
                <input
                  type="number"
                  step="0.01"
                  required
                  value={expenseForm.total}
                  onChange={(e) => setExpenseForm((f) => ({ ...f, total: e.target.value }))}
                  placeholder="Total (€)"
                  className="sm:col-span-2 px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
                <button
                  type="submit"
                  className="sm:col-span-1 rounded-xl bg-rose-600 hover:bg-rose-700 text-white flex items-center justify-center py-2"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </form>

              <div className="divide-y divide-slate-100 text-sm">
                {filteredExpenses.map((r) => (
                  <div key={r.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="font-medium">{r.concept}</span>
                      <span className="px-2 py-0.5 rounded-full text-[11px] bg-slate-100 text-slate-600">
                        {r.subcategory}
                      </span>
                    </div>
                    <div className="flex items-center gap-6">
                      <span className="text-slate-400 text-xs">{r.day}</span>
                      <span className="text-slate-500 text-xs">{r.qty}</span>
                      <span className="font-bold min-w-[90px] text-right">{eur(r.total)}</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => startEditItem('expense', r)}
                          className="p-1 text-slate-400 hover:text-slate-700"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteItem('expense', r.id)}
                          className="p-1 text-rose-400 hover:text-rose-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* 3. Saldo */}
            <section className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-bold text-indigo-600">3. Saldo (Apuntes / Ajustes)</h2>
                <span className="text-xs text-indigo-600 font-medium">
                  Saldo calculado del mes: {eur(calcBalance)}
                </span>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  addItem('balanceItems', balanceForm, () =>
                    setBalanceForm({ concept: '', day: '1', qty: '1', total: '' })
                  );
                }}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2"
              >
                <input
                  type="text"
                  required
                  value={balanceForm.concept}
                  onChange={(e) => setBalanceForm((f) => ({ ...f, concept: e.target.value }))}
                  placeholder="Concepto"
                  className="sm:col-span-6 px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
                <input
                  type="number"
                  min="1"
                  max="31"
                  value={balanceForm.day}
                  onChange={(e) => setBalanceForm((f) => ({ ...f, day: e.target.value }))}
                  className="sm:col-span-2 px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
                <input
                  type="number"
                  min="1"
                  step="any"
                  value={balanceForm.qty}
                  onChange={(e) => setBalanceForm((f) => ({ ...f, qty: e.target.value }))}
                  className="sm:col-span-1 px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
                <input
                  type="number"
                  step="0.01"
                  required
                  value={balanceForm.total}
                  onChange={(e) => setBalanceForm((f) => ({ ...f, total: e.target.value }))}
                  placeholder="Total (€)"
                  className="sm:col-span-2 px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
                <button
                  type="submit"
                  className="sm:col-span-1 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white flex items-center justify-center py-2"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </form>

              <div className="divide-y divide-slate-100 text-sm">
                {monthObj.balanceItems.map((r) => (
                  <div key={r.id} className="py-2.5 flex items-center justify-between gap-3">
                    <span className="font-medium">{r.concept}</span>
                    <div className="flex items-center gap-6">
                      <span className="text-slate-400 text-xs">{r.day}</span>
                      <span className="text-slate-500 text-xs">{r.qty}</span>
                      <span className="font-bold min-w-[90px] text-right">{eur(r.total)}</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => startEditItem('balanceItems', r)}
                          className="p-1 text-slate-400 hover:text-slate-700"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteItem('balanceItems', r.id)}
                          className="p-1 text-rose-400 hover:text-rose-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}

        {/* TAB 2: COMPARISON */}
        {activeTab === 'comparison' && (
          <section className="rounded-2xl bg-white border border-slate-200 p-5 space-y-5">
            <h2 className="font-bold text-base">
              Comparativa Banco vs App ({selectedMonth})
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
              <div className="space-y-3">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">
                    Gasto Banco (€) · Auto: Gasto App + (Ahorro App - Ahorro Banco)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    readOnly
                    value={currentComparisonRow.bankExp.toFixed(2)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-700"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Ahorro Banco (€)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={monthObj.comparison.paperSavings}
                    onChange={(e) =>
                      updateMonth((m) => ({
                        ...m,
                        comparison: { ...m.comparison, paperSavings: e.target.value },
                      }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300"
                  />
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">
                    Gasto App (€) {monthObj.comparison.bankExpenseManual ? '(Manual)' : '(Auto)'}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={
                      monthObj.comparison.bankExpenseManual
                        ? monthObj.comparison.bankExpense
                        : calcExpense.toFixed(2)
                    }
                    onChange={(e) =>
                      updateMonth((m) => ({
                        ...m,
                        comparison: {
                          ...m.comparison,
                          bankExpense: e.target.value,
                          bankExpenseManual: true,
                        },
                      }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">
                    Ahorro App (€) {monthObj.comparison.bankSavingsManual ? '(Manual)' : '(Auto)'}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={
                      monthObj.comparison.bankSavingsManual
                        ? monthObj.comparison.bankSavings
                        : calcBalance.toFixed(2)
                    }
                    onChange={(e) =>
                      updateMonth((m) => ({
                        ...m,
                        comparison: {
                          ...m.comparison,
                          bankSavings: e.target.value,
                          bankSavingsManual: true,
                        },
                      }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs text-slate-500 mb-1">Notas</label>
              <input
                type="text"
                value={monthObj.comparison.notes}
                onChange={(e) =>
                  updateMonth((m) => ({
                    ...m,
                    comparison: { ...m.comparison, notes: e.target.value },
                  }))
                }
                placeholder="Motivo de diferencias..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
              />
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3">Mes</th>
                    <th className="py-2 px-3 text-right">Gasto Banco</th>
                    <th className="py-2 px-3 text-right">Gasto App</th>
                    <th className="py-2 px-3 text-right">Dif. Gasto</th>
                    <th className="py-2 px-3 text-right">Ahorro Banco</th>
                    <th className="py-2 px-3 text-right">Ahorro App</th>
                    <th className="py-2 px-3 text-right">Dif. Ahorro</th>
                    <th className="py-2 pl-3">Notas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {comparisonRows.map((row) => (
                    <tr key={row.ym}>
                      <td className="py-2 pr-3 font-medium">{row.ym}</td>
                      <td className="py-2 px-3 text-right">{eur(row.bankExp)}</td>
                      <td className="py-2 px-3 text-right">{eur(row.appExp)}</td>
                      <td className="py-2 px-3 text-right">{eur(row.diffExp)}</td>
                      <td className="py-2 px-3 text-right">{eur(row.bankSav)}</td>
                      <td className="py-2 px-3 text-right">{eur(row.appSav)}</td>
                      <td className="py-2 px-3 text-right">{eur(row.diffSav)}</td>
                      <td className="py-2 pl-3 text-slate-500">{row.notes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* TAB 3: SUBCATEGORIES */}
        {activeTab === 'subcategories' && (
          <section className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4">
            <h2 className="font-bold text-base">Subapartados de Gastos</h2>

            <form onSubmit={handleAddSubcategory} className="flex gap-2 max-w-md">
              <input
                type="text"
                value={newSubName}
                onChange={(e) => setNewSubName(e.target.value)}
                placeholder="Nuevo subapartado..."
                className="flex-1 px-3 py-2 rounded-xl border border-slate-300 text-sm"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium"
              >
                Añadir
              </button>
            </form>

            <div className="divide-y divide-slate-100 text-sm">
              {data.subcategories.map((sub, idx) => (
                <div key={sub} className="py-2.5 flex items-center justify-between gap-3">
                  {editingSubIdx === idx ? (
                    <div className="flex items-center gap-2 flex-1">
                      <input
                        type="text"
                        value={editingSubValue}
                        onChange={(e) => setEditingSubValue(e.target.value)}
                        className="px-2.5 py-1 rounded-lg border border-slate-300 text-sm flex-1"
                      />
                      <button
                        type="button"
                        onClick={() => handleSaveSubcategory(idx)}
                        className="px-3 py-1 rounded-lg bg-emerald-600 text-white text-xs"
                      >
                        Guardar
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingSubIdx(null)}
                        className="px-2.5 py-1 rounded-lg border text-xs"
                      >
                        Cancelar
                      </button>
                    </div>
                  ) : (
                    <>
                      <span className="font-medium">{sub}</span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSubIdx(idx);
                            setEditingSubValue(sub);
                          }}
                          className="p-1 text-slate-400 hover:text-slate-700"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSubcategory(idx)}
                          className="p-1 text-rose-400 hover:text-rose-600"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* TAB 4: EXPORT & REPORT */}
        {activeTab === 'export' && (
          <section className="space-y-5">
            {/* Selector de tipo de informe */}
            <div className="rounded-2xl bg-white border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
              <div className="flex flex-wrap gap-2">
                {[
                  { id: 'monthly', label: '1. Contabilidad mensual' },
                  { id: 'comparison', label: '2. Comparativa Banco vs App' },
                  { id: 'range', label: '3. Informe entre fechas' },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setExportMode(m.id)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                      exportMode === m.id
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {exportMode === 'monthly' && (
                  <>
                    <select
                      value={exportMonth}
                      onChange={(e) => setExportMonth(e.target.value)}
                      className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                    >
                      {availableMonths.map((ym) => (
                        <option key={ym} value={ym}>
                          {ym} · {formatMonthLabel(ym)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleExportMonthlyCsv}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium flex items-center gap-1.5"
                    >
                      <FileSpreadsheet className="w-4 h-4" /> CSV / Excel
                    </button>
                  </>
                )}

                {exportMode === 'comparison' && (
                  <button
                    type="button"
                    onClick={handleExportComparisonCsv}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium flex items-center gap-1.5"
                  >
                    <FileSpreadsheet className="w-4 h-4" /> CSV / Excel
                  </button>
                )}

                {exportMode === 'range' && (
                  <>
                    <input
                      type="date"
                      value={rangeStart}
                      onChange={(e) => setRangeStart(e.target.value)}
                      className="px-3 py-2 rounded-xl border border-slate-300 text-sm"
                    />
                    <input
                      type="date"
                      value={rangeEnd}
                      onChange={(e) => setRangeEnd(e.target.value)}
                      className="px-3 py-2 rounded-xl border border-slate-300 text-sm"
                    />
                    <select
                      value={reportSortBy}
                      onChange={(e) => setReportSortBy(e.target.value)}
                      className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                    >
                      <option value="date">Orden: Fecha</option>
                      <option value="section">Orden: Apartado</option>
                      <option value="subcategory">Orden: Subapartado</option>
                      <option value="concept">Orden: Concepto</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => setReportSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                      className="px-3 py-2 rounded-xl border border-slate-300 hover:bg-slate-50 text-xs font-medium flex items-center gap-1"
                    >
                      <ArrowUpDown className="w-3.5 h-3.5" />
                      {reportSortDir === 'asc' ? 'Asc ↑' : 'Desc ↓'}
                    </button>
                    <button
                      type="button"
                      onClick={handleExportRangeCsv}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium flex items-center gap-1.5"
                    >
                      <FileSpreadsheet className="w-4 h-4" /> CSV / Excel
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium flex items-center gap-1.5"
                >
                  <Printer className="w-4 h-4" /> Imprimir / PDF
                </button>
              </div>
            </div>

            {/* MODO 1: CONTABILIDAD MENSUAL COMPLETA */}
            {exportMode === 'monthly' && (
              <div className="rounded-2xl bg-white border border-slate-200 p-6 space-y-6">
                <div>
                  <h2 className="font-bold text-lg">
                    Contabilidad Mensual — {formatMonthLabel(exportMonth)} ({exportMonth})
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Resumen completo de ingresos, gastos, saldo y comparativa Banco vs App
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/40">
                    <p className="text-xs text-slate-500">Total Ingresos</p>
                    <p className="text-lg font-bold text-emerald-700">
                      {eur(monthlyReport.incTotal)}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl border border-rose-200 bg-rose-50/40">
                    <p className="text-xs text-slate-500">Total Gastos</p>
                    <p className="text-lg font-bold text-rose-700">
                      {eur(monthlyReport.expTotal)}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl border border-indigo-200 bg-indigo-50/40">
                    <p className="text-xs text-slate-500">Saldo del mes</p>
                    <p className="text-lg font-bold text-indigo-700">
                      {eur(monthlyReport.balTotal)}
                    </p>
                  </div>
                </div>

                {/* Gráfica Ingresos vs Gastos del mes */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                  <h3 className="text-sm font-semibold text-slate-800">
                    Ingresos vs. Gastos ({exportMonth})
                  </h3>
                  {(() => {
                    const maxVal = Math.max(1, monthlyReport.incTotal, monthlyReport.expTotal);
                    return (
                      <div className="space-y-2.5 text-xs">
                        <div className="space-y-1">
                          <div className="flex justify-between">
                            <span className="font-medium text-emerald-700">Ingresos</span>
                            <span className="font-bold">{eur(monthlyReport.incTotal)}</span>
                          </div>
                          <div className="h-3.5 rounded-full bg-slate-200 overflow-hidden">
                            <div
                              className="h-full bg-emerald-500 rounded-full"
                              style={{ width: `${(monthlyReport.incTotal / maxVal) * 100}%` }}
                            />
                          </div>
                        </div>
                        <div className="space-y-1">
                          <div className="flex justify-between">
                            <span className="font-medium text-rose-700">Gastos</span>
                            <span className="font-bold">{eur(monthlyReport.expTotal)}</span>
                          </div>
                          <div className="h-3.5 rounded-full bg-slate-200 overflow-hidden">
                            <div
                              className="h-full bg-rose-500 rounded-full"
                              style={{ width: `${(monthlyReport.expTotal / maxVal) * 100}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>

                {/* Desglose de movimientos del mes */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                  <div className="rounded-xl border border-slate-200 p-4 space-y-2">
                    <h4 className="font-bold text-emerald-700">1. Ingresos</h4>
                    {(monthlyReport.month.income || []).map((r) => (
                      <div key={r.id} className="flex justify-between border-b border-slate-100 pb-1">
                        <span>
                          Día {r.day} · {r.concept}
                        </span>
                        <span className="font-semibold">{eur(r.total)}</span>
                      </div>
                    ))}
                  </div>
                  <div className="rounded-xl border border-slate-200 p-4 space-y-2">
                    <h4 className="font-bold text-rose-700">2. Gastos</h4>
                    {(monthlyReport.month.expense || []).map((r) => (
                      <div key={r.id} className="flex justify-between border-b border-slate-100 pb-1">
                        <span>
                          Día {r.day} · {r.concept}{' '}
                          <span className="text-slate-400">({r.subcategory})</span>
                        </span>
                        <span className="font-semibold">{eur(r.total)}</span>
                      </div>
                    ))}
                  </div>
                  <div className="rounded-xl border border-slate-200 p-4 space-y-2">
                    <h4 className="font-bold text-indigo-700">3. Saldo / Ajustes</h4>
                    {(monthlyReport.month.balanceItems || []).map((r) => (
                      <div key={r.id} className="flex justify-between border-b border-slate-100 pb-1">
                        <span>
                          Día {r.day} · {r.concept}
                        </span>
                        <span className="font-semibold">{eur(r.total)}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Comparativa del mes */}
                <div className="rounded-xl border border-slate-200 p-4 text-xs space-y-2">
                  <h4 className="font-bold text-slate-800">Comparativa Banco vs App ({exportMonth})</h4>
                  <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                    <div>
                      <span className="text-slate-400 block">Gasto Banco</span>
                      <strong>{eur(monthlyReport.compRow.bankExp)}</strong>
                    </div>
                    <div>
                      <span className="text-slate-400 block">Gasto App</span>
                      <strong>{eur(monthlyReport.compRow.appExp)}</strong>
                    </div>
                    <div>
                      <span className="text-slate-400 block">Dif. Gasto</span>
                      <strong>{eur(monthlyReport.compRow.diffExp)}</strong>
                    </div>
                    <div>
                      <span className="text-slate-400 block">Ahorro Banco</span>
                      <strong>{eur(monthlyReport.compRow.bankSav)}</strong>
                    </div>
                    <div>
                      <span className="text-slate-400 block">Ahorro App</span>
                      <strong>{eur(monthlyReport.compRow.appSav)}</strong>
                    </div>
                    <div>
                      <span className="text-slate-400 block">Dif. Ahorro</span>
                      <strong>{eur(monthlyReport.compRow.diffSav)}</strong>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* MODO 2: COMPARATIVA COMPLETA */}
            {exportMode === 'comparison' && (
              <div className="rounded-2xl bg-white border border-slate-200 p-6 space-y-6">
                <div>
                  <h2 className="font-bold text-lg">Informe de Comparativa Banco vs App</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Evolución mensual de gastos y ahorros entre Banco y App
                  </p>
                </div>

                {/* Gráfica comparativa por mes */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                  <h3 className="text-sm font-semibold text-slate-800">
                    Gráfica comparativa de Gastos (Banco vs App)
                  </h3>
                  <div className="space-y-3 text-xs">
                    {comparisonRows.map((row) => (
                      <div key={row.ym} className="space-y-1">
                        <div className="flex justify-between">
                          <span className="font-semibold">{row.ym}</span>
                          <span>
                            Banco: <strong>{eur(row.bankExp)}</strong> · App:{' '}
                            <strong>{eur(row.appExp)}</strong>
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <div className="h-2.5 rounded-full bg-slate-200 overflow-hidden">
                            <div
                              className="h-full bg-amber-500"
                              style={{ width: `${(row.bankExp / maxCompVal) * 100}%` }}
                            />
                          </div>
                          <div className="h-2.5 rounded-full bg-slate-200 overflow-hidden">
                            <div
                              className="h-full bg-blue-600"
                              style={{ width: `${(row.appExp / maxCompVal) * 100}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2 pr-3">Mes</th>
                        <th className="py-2 px-3 text-right">Gasto Banco</th>
                        <th className="py-2 px-3 text-right">Gasto App</th>
                        <th className="py-2 px-3 text-right">Dif. Gasto</th>
                        <th className="py-2 px-3 text-right">Ahorro Banco</th>
                        <th className="py-2 px-3 text-right">Ahorro App</th>
                        <th className="py-2 px-3 text-right">Dif. Ahorro</th>
                        <th className="py-2 pl-3">Notas</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {comparisonRows.map((row) => (
                        <tr key={row.ym}>
                          <td className="py-2 pr-3 font-medium">{row.ym}</td>
                          <td className="py-2 px-3 text-right">{eur(row.bankExp)}</td>
                          <td className="py-2 px-3 text-right">{eur(row.appExp)}</td>
                          <td className="py-2 px-3 text-right">{eur(row.diffExp)}</td>
                          <td className="py-2 px-3 text-right">{eur(row.bankSav)}</td>
                          <td className="py-2 px-3 text-right">{eur(row.appSav)}</td>
                          <td className="py-2 px-3 text-right">{eur(row.diffSav)}</td>
                          <td className="py-2 pl-3 text-slate-500">{row.notes}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* MODO 3: INFORME ENTRE FECHAS */}
            {exportMode === 'range' && (
              <div className="rounded-2xl bg-white border border-slate-200 p-6 space-y-6">
                <div>
                  <h2 className="font-bold text-lg">
                    Informe Contable del Hogar ({rangeStart} a {rangeEnd})
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Ingresos: {eur(reportTotals.bySection.Ingreso)} · Gastos:{' '}
                    {eur(reportTotals.bySection.Gasto)} · Saldo: {eur(reportTotals.net)}
                  </p>
                </div>

                {/* Gráfica comparativa Ingresos vs Gastos */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                  <h3 className="text-sm font-semibold text-slate-800">
                    Comparativa visual Ingresos vs. Gastos
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div className="space-y-1.5">
                      <div className="flex justify-between">
                        <span className="font-semibold text-emerald-700">Ingresos</span>
                        <span className="font-bold">{eur(reportTotals.bySection.Ingreso)}</span>
                      </div>
                      <svg
                        viewBox="0 0 100 10"
                        preserveAspectRatio="none"
                        className="w-full h-4 rounded-full bg-slate-200 overflow-hidden"
                      >
                        <rect
                          x="0"
                          y="0"
                          width={(Number(reportTotals.bySection.Ingreso || 0) / maxIncExpRange) * 100}
                          height="10"
                          rx="5"
                          fill="#10b981"
                        />
                      </svg>
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex justify-between">
                        <span className="font-semibold text-rose-700">Gastos</span>
                        <span className="font-bold">{eur(reportTotals.bySection.Gasto)}</span>
                      </div>
                      <svg
                        viewBox="0 0 100 10"
                        preserveAspectRatio="none"
                        className="w-full h-4 rounded-full bg-slate-200 overflow-hidden"
                      >
                        <rect
                          x="0"
                          y="0"
                          width={(Number(reportTotals.bySection.Gasto || 0) / maxIncExpRange) * 100}
                          height="10"
                          rx="5"
                          fill="#ef4444"
                        />
                      </svg>
                    </div>
                  </div>
                </div>

                {/* Totals by section */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/40">
                    <p className="text-xs text-slate-500">Total Ingresos</p>
                    <p className="text-lg font-bold text-emerald-700">
                      {eur(reportTotals.bySection.Ingreso)}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl border border-rose-200 bg-rose-50/40">
                    <p className="text-xs text-slate-500">Total Gastos</p>
                    <p className="text-lg font-bold text-rose-700">
                      {eur(reportTotals.bySection.Gasto)}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl border border-indigo-200 bg-indigo-50/40">
                    <p className="text-xs text-slate-500">Total Saldo / Ajustes</p>
                    <p className="text-lg font-bold text-indigo-700">
                      {eur(reportTotals.bySection.Saldo)}
                    </p>
                  </div>
                </div>

                {/* Totals by subcategory + color chart */}
                {reportTotals.bySubcategory.length > 0 && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                    <h3 className="text-sm font-semibold text-slate-800">
                      Totales por subapartado y gráfica de gastos
                    </h3>
                    <div className="space-y-2.5">
                      {reportTotals.bySubcategory.map((item, idx) => {
                        const color = CHART_COLORS[idx % CHART_COLORS.length];
                        const widthPct = (item.total / maxSubTotal) * 100;
                        const sharePct =
                          reportTotals.bySection.Gasto > 0
                            ? ((item.total / reportTotals.bySection.Gasto) * 100).toFixed(1)
                            : '0.0';
                        return (
                          <div key={item.name} className="space-y-1">
                            <div className="flex justify-between text-xs">
                              <span className="font-medium text-slate-700 flex items-center gap-2">
                                <span
                                  className="w-2.5 h-2.5 rounded-full inline-block"
                                  style={{ backgroundColor: color }}
                                />
                                {item.name}
                              </span>
                              <span className="font-bold text-slate-900">
                                {eur(item.total)} ({sharePct}%)
                              </span>
                            </div>
                            <svg
                              viewBox="0 0 100 6"
                              preserveAspectRatio="none"
                              className="w-full h-3 rounded-full bg-slate-200 overflow-hidden"
                            >
                              <rect x="0" y="0" width={widthPct} height="6" rx="3" fill={color} />
                            </svg>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Sorted rows table */}
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2 pr-3">Fecha</th>
                        <th className="py-2 px-3">Apartado</th>
                        <th className="py-2 px-3">Subapartado</th>
                        <th className="py-2 px-3">Concepto</th>
                        <th className="py-2 px-3 text-right">Cant.</th>
                        <th className="py-2 pl-3 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {sortedReportRows.map((r) => (
                        <tr key={r.id}>
                          <td className="py-2 pr-3 whitespace-nowrap">{r.date}</td>
                          <td className="py-2 px-3">{r.section}</td>
                          <td className="py-2 px-3">{r.subcategory}</td>
                          <td className="py-2 px-3">{r.concept}</td>
                          <td className="py-2 px-3 text-right">{r.qty}</td>
                          <td className="py-2 pl-3 text-right font-semibold">{eur(r.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        )}
      </main>

      {/* Edit Row Modal */}
      {editingRow && (
        <div className="fixed inset-0 z-40 bg-black/40 flex items-center justify-center p-4">
          <form
            onSubmit={saveEditItem}
            className="w-full max-w-md rounded-2xl bg-white border border-slate-200 p-5 space-y-3"
          >
            <h3 className="font-bold text-base">Editar movimiento</h3>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Concepto</label>
              <input
                type="text"
                required
                value={editingRow.concept}
                onChange={(e) => setEditingRow((r) => ({ ...r, concept: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
              />
            </div>
            {editingRow.section === 'expense' && (
              <div>
                <label className="block text-xs text-slate-500 mb-1">Subapartado</label>
                <select
                  value={editingRow.subcategory}
                  onChange={(e) => setEditingRow((r) => ({ ...r, subcategory: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                >
                  {data.subcategories.map((sub) => (
                    <option key={sub} value={sub}>
                      {sub}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-xs text-slate-500 mb-1">Día</label>
                <input
                  type="number"
                  min="1"
                  max="31"
                  value={editingRow.day}
                  onChange={(e) => setEditingRow((r) => ({ ...r, day: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Cantidad</label>
                <input
                  type="number"
                  min="1"
                  step="any"
                  value={editingRow.qty}
                  onChange={(e) => setEditingRow((r) => ({ ...r, qty: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Total (€)</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={editingRow.total}
                  onChange={(e) => setEditingRow((r) => ({ ...r, total: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="px-4 py-2 rounded-xl border text-sm"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-medium"
              >
                Guardar
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}