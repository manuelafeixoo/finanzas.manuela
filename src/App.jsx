import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Wallet,
  Plus,
  Trash2,
  Pencil,
  Check,
  X,
  LogOut,
  Download,
  Upload,
  RotateCcw,
  FileSpreadsheet,
  Printer,
  ChevronLeft,
  ChevronRight,
  Scale,
  Tag,
  Lock,
  Mail,
  Sparkles,
  AlertCircle,
} from 'lucide-react';
import { supabase, HOUSEHOLD_ID, isSupabaseConfigured } from './lib/supabase';

const TABLE_NAME = 'household_accounting';
const CACHE_PREFIX = 'hogar_contable_cache_';

const DEFAULT_EXPENSE_CATEGORIES = [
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

const MONTHS_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

const eur = (n) =>
  new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(Number(n) || 0);

const uid = (p) => `${p}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

const getCurrentMonthKey = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
};

const shiftMonthKey = (monthKey, delta) => {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const formatMonthLabel = (monthKey) => {
  const [y, m] = monthKey.split('-').map(Number);
  return `${MONTHS_ES[(m || 1) - 1]} ${y}`;
};

const createEmptyMonthData = () => ({
  incomes: [], // { id, concept, day, quantity, total }
  expenses: [], // { id, concept, day, quantity, total, category }
  saldoItems: [], // { id, concept, day, quantity, total } (apuntes informativos del apartado Saldo)
  overrides: {
    incomeTotal: null, // number | null
    expenseTotal: null, // number | null
    saldoTotal: null, // number | null
  },
  comparison: {
    paperExpense: '',
    paperSavings: '',
    bankExpenseOverride: null, // number | null (si es null se pre-rellena automático)
    bankSavingsOverride: null, // number | null
    notes: '',
  },
});

const INITIAL_STATE = {
  categories: [...DEFAULT_EXPENSE_CATEGORIES],
  months: {}, // { 'YYYY-MM': monthData }
};

const normalizeState = (raw) => ({
  categories:
    Array.isArray(raw?.categories) && raw.categories.length > 0
      ? raw.categories
      : [...DEFAULT_EXPENSE_CATEGORIES],
  months: raw?.months && typeof raw.months === 'object' ? raw.months : {},
});

const getMonthData = (state, monthKey) => {
  const m = state.months?.[monthKey];
  if (!m) return createEmptyMonthData();
  return {
    incomes: Array.isArray(m.incomes) ? m.incomes : [],
    expenses: Array.isArray(m.expenses) ? m.expenses : [],
    saldoItems: Array.isArray(m.saldoItems) ? m.saldoItems : [],
    overrides: {
      incomeTotal: m.overrides?.incomeTotal ?? null,
      expenseTotal: m.overrides?.expenseTotal ?? null,
      saldoTotal: m.overrides?.saldoTotal ?? null,
    },
    comparison: {
      paperExpense: m.comparison?.paperExpense ?? '',
      paperSavings: m.comparison?.paperSavings ?? '',
      bankExpenseOverride: m.comparison?.bankExpenseOverride ?? null,
      bankSavingsOverride: m.comparison?.bankSavingsOverride ?? null,
      notes: m.comparison?.notes ?? '',
    },
  };
};

export default function App() {
  // --- Auth state ---
  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authMode, setAuthMode] = useState('password'); // 'password' | 'magic'
  const [authMsg, setAuthMsg] = useState('');
  const [authError, setAuthError] = useState('');

  // --- App state ---
  const [state, setState] = useState(INITIAL_STATE);
  const [syncStatus, setSyncStatus] = useState('idle'); // idle | conectando | sincronizado | guardando | error
  const [activeTab, setActiveTab] = useState('contabilidad'); // contabilidad | comparativa | categorias | exportar
  const [selectedMonth, setSelectedMonth] = useState(getCurrentMonthKey);

  // Form states for adding items
  const [incForm, setIncForm] = useState({ concept: '', day: '1', quantity: '1', total: '' });
  const [expForm, setExpForm] = useState({
    concept: '',
    day: '1',
    quantity: '1',
    total: '',
    category: DEFAULT_EXPENSE_CATEGORIES[0],
  });
  const [salForm, setSalForm] = useState({ concept: '', day: '1', quantity: '1', total: '' });

  // Category filter & management
  const [expenseCategoryFilter, setExpenseCategoryFilter] = useState('all');
  const [newCategoryName, setNewCategoryName] = useState('');
  const [editingCat, setEditingCat] = useState(null);
  const [editingCatValue, setEditingCatValue] = useState('');

  // Inline item edit
  const [editingItem, setEditingItem] = useState(null); // { section, id, data }

  // Export range
  const [exportStart, setExportStart] = useState(() => `${getCurrentMonthKey()}-01`);
  const [exportEnd, setExportEnd] = useState(() => {
    const now = new Date();
    const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    return `${getCurrentMonthKey()}-${String(lastDay).padStart(2, '0')}`;
  });

  const skipNextPushRef = useRef(false);
  const isSavingRef = useRef(false);
  const stateRef = useRef(state);
  stateRef.current = state;

  const cacheKey = session?.user?.id ? `${CACHE_PREFIX}${session.user.id}` : null;

  // --- 1. Supabase Auth session listener ---
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      setAuthLoading(false);
      return;
    }

    supabase.auth.getSession().then(({ data }) => {
      setSession(data?.session ?? null);
      setAuthLoading(false);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession ?? null);
      if (!nextSession) {
        // Limpiar caché local al cerrar sesión
        Object.keys(localStorage).forEach((k) => {
          if (k.startsWith(CACHE_PREFIX)) localStorage.removeItem(k);
        });
        setState(INITIAL_STATE);
        setSyncStatus('idle');
      }
    });

    return () => {
      listener?.subscription?.unsubscribe();
    };
  }, []);

  // --- 2. Load data & Realtime ONLY when authenticated ---
  useEffect(() => {
    if (!session || !supabase) return;
    let active = true;

    // Leer caché temporal si existe para esta sesión
    if (cacheKey) {
      try {
        const cached = localStorage.getItem(cacheKey);
        if (cached) {
          skipNextPushRef.current = true;
          setState(normalizeState(JSON.parse(cached)));
        }
      } catch (_) {}
    }

    const fetchRemote = async () => {
      setSyncStatus('conectando');
      const { data, error } = await supabase
        .from(TABLE_NAME)
        .select('data')
        .eq('household_id', HOUSEHOLD_ID)
        .maybeSingle();

      if (!active) return;
      if (error) {
        setSyncStatus('error');
        return;
      }

      if (data?.data) {
        const remote = normalizeState(data.data);
        skipNextPushRef.current = true;
        setState(remote);
        if (cacheKey) localStorage.setItem(cacheKey, JSON.stringify(remote));
        setSyncStatus('sincronizado');
      } else {
        // Primera vez del hogar en Supabase
        const seed = normalizeState(INITIAL_STATE);
        await supabase.from(TABLE_NAME).upsert(
          {
            household_id: HOUSEHOLD_ID,
            data: seed,
            updated_at: new Date().toISOString(),
            updated_by: session.user.id,
          },
          { onConflict: 'household_id' }
        );
        if (active) setSyncStatus('sincronizado');
      }
    };

    fetchRemote();

    const channel = supabase
      .channel(`accounting-${HOUSEHOLD_ID}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: TABLE_NAME,
          filter: `household_id=eq.${HOUSEHOLD_ID}`,
        },
        (payload) => {
          if (!active || isSavingRef.current) return;
          const nextData = payload.new?.data;
          if (!nextData) return;
          const remote = normalizeState(nextData);
          const remoteStr = JSON.stringify(remote);
          if (remoteStr !== JSON.stringify(stateRef.current)) {
            skipNextPushRef.current = true;
            setState(remote);
            if (cacheKey) localStorage.setItem(cacheKey, remoteStr);
            setSyncStatus('sincronizado');
          }
        }
      )
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [session, cacheKey]);

  // --- 3. Persist state changes to cache + Supabase ---
  useEffect(() => {
    if (!session || !supabase) return;

    if (cacheKey) {
      try {
        localStorage.setItem(cacheKey, JSON.stringify(state));
      } catch (_) {}
    }

    if (skipNextPushRef.current) {
      skipNextPushRef.current = false;
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      isSavingRef.current = true;
      setSyncStatus('guardando');
      try {
        const { error } = await supabase.from(TABLE_NAME).upsert(
          {
            household_id: HOUSEHOLD_ID,
            data: state,
            updated_at: new Date().toISOString(),
            updated_by: session.user.id,
          },
          { onConflict: 'household_id' }
        );
        if (!cancelled) setSyncStatus(error ? 'error' : 'sincronizado');
      } catch (_) {
        if (!cancelled) setSyncStatus('error');
      } finally {
        setTimeout(() => {
          isSavingRef.current = false;
        }, 250);
      }
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [state, session, cacheKey]);

  // Keep expForm.category valid if categories change
  useEffect(() => {
    if (!state.categories.includes(expForm.category)) {
      setExpForm((prev) => ({ ...prev, category: state.categories[0] || '' }));
    }
  }, [state.categories, expForm.category]);

  // --- Helpers to update selected month ---
  const currentMonth = useMemo(
    () => getMonthData(state, selectedMonth),
    [state, selectedMonth]
  );

  const updateMonth = (monthKey, updater) => {
    setState((prev) => {
      const existing = getMonthData(prev, monthKey);
      const nextMonth = updater(existing);
      return {
        ...prev,
        months: {
          ...prev.months,
          [monthKey]: nextMonth,
        },
      };
    });
  };

  // --- Live calculations (NO carry-over from previous month) ---
  const autoIncomeTotal = useMemo(
    () => currentMonth.incomes.reduce((s, x) => s + (Number(x.total) || 0), 0),
    [currentMonth.incomes]
  );
  const autoExpenseTotal = useMemo(
    () => currentMonth.expenses.reduce((s, x) => s + (Number(x.total) || 0), 0),
    [currentMonth.expenses]
  );

  const effectiveIncomeTotal =
    currentMonth.overrides.incomeTotal !== null
      ? Number(currentMonth.overrides.incomeTotal)
      : autoIncomeTotal;

  const effectiveExpenseTotal =
    currentMonth.overrides.expenseTotal !== null
      ? Number(currentMonth.overrides.expenseTotal)
      : autoExpenseTotal;

  const autoSaldoTotal = effectiveIncomeTotal - effectiveExpenseTotal;
  const effectiveSaldoTotal =
    currentMonth.overrides.saldoTotal !== null
      ? Number(currentMonth.overrides.saldoTotal)
      : autoSaldoTotal;

  // --- Auth actions ---
  const handleLogin = async (e) => {
    e.preventDefault();
    setAuthError('');
    setAuthMsg('');
    if (!supabase) return;

    if (authMode === 'magic') {
      const { error } = await supabase.auth.signInWithOtp({
        email: authEmail.trim(),
        options: { emailRedirectTo: window.location.origin + window.location.pathname },
      });
      if (error) setAuthError(error.message);
      else setAuthMsg('Te hemos enviado un enlace mágico a tu correo.');
    } else {
      const { error } = await supabase.auth.signInWithPassword({
        email: authEmail.trim(),
        password: authPassword,
      });
      if (error) setAuthError('Credenciales incorrectas o usuario no autorizado.');
    }
  };

  const handleLogout = async () => {
    if (!window.confirm('¿Seguro que quieres cerrar sesión?')) return;
    if (cacheKey) localStorage.removeItem(cacheKey);
    await supabase?.auth.signOut();
  };

  // --- CRUD for Incomes / Expenses / Saldo ---
  const checkOverridesOnRecalc = (overrides) => {
    const hasManual =
      overrides.incomeTotal !== null ||
      overrides.expenseTotal !== null ||
      overrides.saldoTotal !== null;
    if (!hasManual) return overrides;
    const keep = window.confirm(
      'Hay totales con ajuste manual en este mes. ¿Quieres CONSERVAR los ajustes manuales?\n\nPulsa Aceptar para conservarlos o Cancelar para volver al cálculo automático.'
    );
    return keep ? overrides : { incomeTotal: null, expenseTotal: null, saldoTotal: null };
  };

  const handleAddItem = (section, e) => {
    e.preventDefault();
    const form = section === 'incomes' ? incForm : section === 'expenses' ? expForm : salForm;
    const totalNum = parseFloat(form.total);
    if (!form.concept.trim() || isNaN(totalNum)) return;

    const newItem = {
      id: uid(section.slice(0, 3)),
      concept: form.concept.trim(),
      day: Math.min(31, Math.max(1, parseInt(form.day, 10) || 1)),
      quantity: parseFloat(form.quantity) || 1,
      total: totalNum,
      ...(section === 'expenses' ? { category: form.category || state.categories[0] || '' } : {}),
    };

    updateMonth(selectedMonth, (m) => ({
      ...m,
      [section]: [...m[section], newItem].sort((a, b) => a.day - b.day),
      overrides: checkOverridesOnRecalc(m.overrides),
    }));

    if (section === 'incomes') setIncForm({ concept: '', day: '1', quantity: '1', total: '' });
    if (section === 'expenses')
      setExpForm((p) => ({ ...p, concept: '', day: '1', quantity: '1', total: '' }));
    if (section === 'saldoItems') setSalForm({ concept: '', day: '1', quantity: '1', total: '' });
  };

  const handleDeleteItem = (section, id) => {
    if (!window.confirm('¿Eliminar este movimiento?')) return;
    updateMonth(selectedMonth, (m) => ({
      ...m,
      [section]: m[section].filter((x) => x.id !== id),
      overrides: checkOverridesOnRecalc(m.overrides),
    }));
  };

  const startEditItem = (section, item) => {
    setEditingItem({ section, id: item.id, data: { ...item } });
  };

  const saveEditItem = () => {
    if (!editingItem) return;
    const { section, id, data } = editingItem;
    const totalNum = parseFloat(data.total);
    if (!data.concept.trim() || isNaN(totalNum)) return;

    updateMonth(selectedMonth, (m) => ({
      ...m,
      [section]: m[section]
        .map((x) =>
          x.id === id
            ? {
                ...x,
                ...data,
                concept: data.concept.trim(),
                day: Math.min(31, Math.max(1, parseInt(data.day, 10) || 1)),
                quantity: parseFloat(data.quantity) || 1,
                total: totalNum,
              }
            : x
        )
        .sort((a, b) => a.day - b.day),
      overrides: checkOverridesOnRecalc(m.overrides),
    }));
    setEditingItem(null);
  };

  const setManualOverride = (field, currentValue) => {
    const input = window.prompt(
      'Introduce el importe manual (€) para este total (deja vacío para volver a automático):',
      String(currentValue)
    );
    if (input === null) return;
    if (input.trim() === '') {
      updateMonth(selectedMonth, (m) => ({
        ...m,
        overrides: { ...m.overrides, [field]: null },
      }));
      return;
    }
    const parsed = parseFloat(input.replace(',', '.'));
    if (isNaN(parsed)) return;
    updateMonth(selectedMonth, (m) => ({
      ...m,
      overrides: { ...m.overrides, [field]: parsed },
    }));
  };

  const clearOverride = (field) => {
    updateMonth(selectedMonth, (m) => ({
      ...m,
      overrides: { ...m.overrides, [field]: null },
    }));
  };

  // --- Categories CRUD ---
  const handleAddCategory = (e) => {
    e.preventDefault();
    const name = newCategoryName.trim();
    if (!name || state.categories.includes(name)) return;
    setState((prev) => ({ ...prev, categories: [...prev.categories, name] }));
    setNewCategoryName('');
  };

  const handleRenameCategory = (oldName) => {
    const nextName = editingCatValue.trim();
    if (!nextName || oldName === nextName) {
      setEditingCat(null);
      return;
    }
    setState((prev) => {
      const nextMonths = { ...prev.months };
      Object.keys(nextMonths).forEach((mk) => {
        if (Array.isArray(nextMonths[mk]?.expenses)) {
          nextMonths[mk] = {
            ...nextMonths[mk],
            expenses: nextMonths[mk].expenses.map((ex) =>
              ex.category === oldName ? { ...ex, category: nextName } : ex
            ),
          };
        }
      });
      return {
        ...prev,
        categories: prev.categories.map((c) => (c === oldName ? nextName : c)),
        months: nextMonths,
      };
    });
    setEditingCat(null);
  };

  const handleDeleteCategory = (name) => {
    if (state.categories.length <= 1) return;
    if (!window.confirm(`¿Eliminar el subapartado "${name}"?`)) return;
    const fallback = state.categories.find((c) => c !== name) || '';
    setState((prev) => {
      const nextMonths = { ...prev.months };
      Object.keys(nextMonths).forEach((mk) => {
        if (Array.isArray(nextMonths[mk]?.expenses)) {
          nextMonths[mk] = {
            ...nextMonths[mk],
            expenses: nextMonths[mk].expenses.map((ex) =>
              ex.category === name ? { ...ex, category: fallback } : ex
            ),
          };
        }
      });
      return {
        ...prev,
        categories: prev.categories.filter((c) => c !== name),
        months: nextMonths,
      };
    });
  };

  // --- Backup JSON Export / Import / Reset ---
  const handleExportJSON = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `contabilidad-hogar-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJSON = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!parsed || typeof parsed !== 'object') return;
        if (
          window.confirm(
            '¿Sobrescribir TODOS los datos actuales con esta copia de seguridad JSON?'
          )
        ) {
          setState(normalizeState(parsed));
        }
      } catch (_) {
        alert('El archivo JSON no es válido.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleResetAll = () => {
    if (
      !window.confirm(
        'ATENCIÓN: ¿Seguro que quieres reiniciar todos los datos contables del hogar?'
      )
    )
      return;
    setState(INITIAL_STATE);
  };

  // --- Export by Date Range (CSV w/ BOM + Printable PDF) ---
  const rangeReport = useMemo(() => {
    const rows = [];
    const comparisons = [];
    let totalInc = 0;
    let totalExp = 0;

    const sortedMonths = Object.keys(state.months).sort();
    sortedMonths.forEach((mk) => {
      const m = getMonthData(state, mk);
      const [y, mo] = mk.split('-');
      let monthIncluded = false;

      m.incomes.forEach((it) => {
        const dateStr = `${y}-${mo}-${String(it.day).padStart(2, '0')}`;
        if (dateStr >= exportStart && dateStr <= exportEnd) {
          rows.push({ date: dateStr, section: 'Ingreso', category: '-', ...it });
          totalInc += Number(it.total) || 0;
          monthIncluded = true;
        }
      });

      m.expenses.forEach((it) => {
        const dateStr = `${y}-${mo}-${String(it.day).padStart(2, '0')}`;
        if (dateStr >= exportStart && dateStr <= exportEnd) {
          rows.push({ date: dateStr, section: 'Gasto', category: it.category || '-', ...it });
          totalExp += Number(it.total) || 0;
          monthIncluded = true;
        }
      });

      m.saldoItems.forEach((it) => {
        const dateStr = `${y}-${mo}-${String(it.day).padStart(2, '0')}`;
        if (dateStr >= exportStart && dateStr <= exportEnd) {
          rows.push({ date: dateStr, section: 'Saldo', category: '-', ...it });
          monthIncluded = true;
        }
      });

      if (monthIncluded || (mk >= exportStart.slice(0, 7) && mk <= exportEnd.slice(0, 7))) {
        const autoE = m.expenses.reduce((s, x) => s + (Number(x.total) || 0), 0);
        const autoI = m.incomes.reduce((s, x) => s + (Number(x.total) || 0), 0);
        const autoS = autoI - autoE;
        const bankE =
          m.comparison.bankExpenseOverride !== null
            ? Number(m.comparison.bankExpenseOverride)
            : autoE;
        const bankS =
          m.comparison.bankSavingsOverride !== null
            ? Number(m.comparison.bankSavingsOverride)
            : autoS;
        const paperE = m.comparison.paperExpense !== '' ? Number(m.comparison.paperExpense) : 0;
        const paperS = m.comparison.paperSavings !== '' ? Number(m.comparison.paperSavings) : 0;

        comparisons.push({
          month: mk,
          paperExpense: paperE,
          bankExpense: bankE,
          diffExpense: paperE - bankE,
          paperSavings: paperS,
          bankSavings: bankS,
          diffSavings: paperS - bankS,
          notes: m.comparison.notes || '',
        });
      }
    });

    rows.sort((a, b) => a.date.localeCompare(b.date));
    return { rows, comparisons, totalInc, totalExp, saldo: totalInc - totalExp };
  }, [state, exportStart, exportEnd]);

  const handleExportCSV = () => {
    const sep = ';';
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [
      `REPORTE CONTABLE DEL HOGAR (${exportStart} a ${exportEnd})`,
      '',
      ['Fecha', 'Apartado', 'Subapartado', 'Concepto', 'Día', 'Cantidad', 'Total (€)'].map(esc).join(sep),
      ...rangeReport.rows.map((r) =>
        [
          r.date,
          r.section,
          r.category,
          r.concept,
          r.day,
          String(r.quantity).replace('.', ','),
          Number(r.total).toFixed(2).replace('.', ','),
        ]
          .map(esc)
          .join(sep)
      ),
      '',
      ['TOTAL INGRESOS', Number(rangeReport.totalInc).toFixed(2).replace('.', ',')].map(esc).join(sep),
      ['TOTAL GASTOS', Number(rangeReport.totalExp).toFixed(2).replace('.', ',')].map(esc).join(sep),
      ['SALDO NETO', Number(rangeReport.saldo).toFixed(2).replace('.', ',')].map(esc).join(sep),
      '',
      'COMPARATIVA PAPEL VS BANCO',
      [
        'Mes',
        'Gasto Papel (€)',
        'Gasto Banco (€)',
        'Dif. Gasto (€)',
        'Ahorro Papel (€)',
        'Ahorro Banco (€)',
        'Dif. Ahorro (€)',
        'Notas',
      ]
        .map(esc)
        .join(sep),
      ...rangeReport.comparisons.map((c) =>
        [
          c.month,
          c.paperExpense.toFixed(2).replace('.', ','),
          c.bankExpense.toFixed(2).replace('.', ','),
          c.diffExpense.toFixed(2).replace('.', ','),
          c.paperSavings.toFixed(2).replace('.', ','),
          c.bankSavings.toFixed(2).replace('.', ','),
          c.diffSavings.toFixed(2).replace('.', ','),
          c.notes,
        ]
          .map(esc)
          .join(sep)
      ),
    ];

    // UTF-8 con BOM para que Excel abra tildes y símbolo € correctamente
    const csvContent = '\uFEFF' + lines.join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `contabilidad-hogar-${exportStart}_${exportEnd}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // --- If Supabase env vars are missing ---
  if (!isSupabaseConfigured) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-3">
          <div className="flex items-center gap-2 text-amber-400">
            <AlertCircle className="w-5 h-5" />
            <h1 className="font-bold text-lg">Configuración pendiente</h1>
          </div>
          <p className="text-sm text-slate-300">
            Faltan las variables de entorno <code>VITE_SUPABASE_URL</code> y{' '}
            <code>VITE_SUPABASE_ANON_KEY</code>. Revisa el archivo <code>.env.example</code> o los
            Secrets de GitHub Actions.
          </p>
        </div>
      </div>
    );
  }

  // --- Loading auth ---
  if (authLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-slate-500 text-sm">
        Verificando sesión segura...
      </div>
    );
  }

  // --- LOGIN SCREEN (no data loaded or shown) ---
  if (!session) {
    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-sm p-6 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-bold text-lg text-slate-900">Contabilidad del Hogar</h1>
              <p className="text-xs text-slate-500">Acceso privado · Espacio protegido</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 text-xs font-medium">
            <button
              type="button"
              onClick={() => setAuthMode('password')}
              className={`py-1.5 rounded-lg ${
                authMode === 'password' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500'
              }`}
            >
              Email y contraseña
            </button>
            <button
              type="button"
              onClick={() => setAuthMode('magic')}
              className={`py-1.5 rounded-lg ${
                authMode === 'magic' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500'
              }`}
            >
              Magic Link
            </button>
          </div>

          <form onSubmit={handleLogin} className="space-y-3 text-sm">
            <div>
              <label className="block text-xs text-slate-500 mb-1">Correo electrónico</label>
              <input
                type="email"
                required
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder="correo@hogar.com"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            {authMode === 'password' && (
              <div>
                <label className="block text-xs text-slate-500 mb-1">Contraseña</label>
                <input
                  type="password"
                  required
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            )}

            {authError && (
              <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg p-2">
                {authError}
              </p>
            )}
            {authMsg && (
              <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg p-2">
                {authMsg}
              </p>
            )}

            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold flex items-center justify-center gap-2"
            >
              {authMode === 'magic' ? <Mail className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
              {authMode === 'magic' ? 'Enviar enlace de acceso' : 'Iniciar sesión'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // --- Filtered expenses ---
  const visibleExpenses =
    expenseCategoryFilter === 'all'
      ? currentMonth.expenses
      : currentMonth.expenses.filter((x) => x.category === expenseCategoryFilter);

  // --- Comparison values ---
  const bankExpenseVal =
    currentMonth.comparison.bankExpenseOverride !== null
      ? Number(currentMonth.comparison.bankExpenseOverride)
      : effectiveExpenseTotal;
  const bankSavingsVal =
    currentMonth.comparison.bankSavingsOverride !== null
      ? Number(currentMonth.comparison.bankSavingsOverride)
      : effectiveSaldoTotal;
  const paperExpenseVal =
    currentMonth.comparison.paperExpense !== '' ? Number(currentMonth.comparison.paperExpense) : 0;
  const paperSavingsVal =
    currentMonth.comparison.paperSavings !== '' ? Number(currentMonth.comparison.paperSavings) : 0;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Header */}
      <header className="no-print sticky top-0 z-20 bg-white border-b border-slate-200 px-4 py-3">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center">
              <Wallet className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-bold text-base leading-tight">Contabilidad del Hogar</h1>
              <p className="text-[11px] text-slate-500">
                {session.user.email} ·{' '}
                <span
                  className={
                    syncStatus === 'sincronizado'
                      ? 'text-emerald-600 font-medium'
                      : syncStatus === 'error'
                      ? 'text-red-600 font-medium'
                      : 'text-amber-600 font-medium'
                  }
                >
                  {syncStatus === 'sincronizado'
                    ? 'Sincronizado'
                    : syncStatus === 'guardando'
                    ? 'Guardando...'
                    : syncStatus === 'error'
                    ? 'Error de sincronización'
                    : 'Conectando...'}
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Month selector */}
            <div className="flex items-center gap-1 bg-slate-100 rounded-xl px-1.5 py-1">
              <button
                type="button"
                onClick={() => setSelectedMonth((m) => shiftMonthKey(m, -1))}
                className="p-1 rounded-lg hover:bg-white"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => e.target.value && setSelectedMonth(e.target.value)}
                className="text-xs font-semibold bg-transparent px-1 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setSelectedMonth((m) => shiftMonthKey(m, 1))}
                className="p-1 rounded-lg hover:bg-white"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={handleExportJSON}
              title="Exportar copia JSON"
              className="p-2 rounded-xl border border-slate-300 hover:bg-slate-100"
            >
              <Download className="w-4 h-4" />
            </button>
            <label
              title="Importar copia JSON"
              className="p-2 rounded-xl border border-slate-300 hover:bg-slate-100 cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <input
                type="file"
                accept=".json,application/json"
                onChange={handleImportJSON}
                className="hidden"
              />
            </label>
            <button
              type="button"
              onClick={handleResetAll}
              title="Reiniciar datos"
              className="p-2 rounded-xl border border-slate-300 hover:bg-red-50 text-red-600"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleLogout}
              title="Cerrar sesión"
              className="px-3 py-1.5 rounded-xl border border-slate-300 hover:bg-slate-100 text-xs font-medium flex items-center gap-1.5"
            >
              <LogOut className="w-3.5 h-3.5" />
              Salir
            </button>
          </div>
        </div>

        {/* Navigation tabs */}
        <div className="max-w-6xl mx-auto flex gap-1.5 mt-3 overflow-x-auto">
          {[
            { id: 'contabilidad', label: 'Contabilidad mensual', icon: Wallet },
            { id: 'comparativa', label: 'Comparativa Papel vs. Banco', icon: Scale },
            { id: 'categorias', label: 'Subapartados de Gastos', icon: Tag },
            { id: 'exportar', label: 'Exportar (CSV / PDF)', icon: FileSpreadsheet },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 shrink-0 ${
                  activeTab === t.id
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </header>

      <main className="max-w-6xl mx-auto p-4 space-y-6">
        {/* TAB 1: CONTABILIDAD MENSUAL */}
        {activeTab === 'contabilidad' && (
          <>
            {/* Summary cards with manual override indicator */}
            <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Ingresos Card */}
              <div className="p-4 rounded-2xl bg-white border border-slate-200 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-500">
                    Total Ingresos ({formatMonthLabel(selectedMonth)})
                  </span>
                  <button
                    type="button"
                    onClick={() => setManualOverride('incomeTotal', effectiveIncomeTotal)}
                    className="text-[11px] text-emerald-600 hover:underline flex items-center gap-1"
                  >
                    <Pencil className="w-3 h-3" /> Ajustar
                  </button>
                </div>
                <p className="text-2xl font-bold text-emerald-600">{eur(effectiveIncomeTotal)}</p>
                {currentMonth.overrides.incomeTotal !== null && (
                  <div className="flex items-center justify-between text-[11px] text-amber-700 bg-amber-50 px-2 py-1 rounded-lg">
                    <span>Ajuste manual (Auto: {eur(autoIncomeTotal)})</span>
                    <button
                      type="button"
                      onClick={() => clearOverride('incomeTotal')}
                      className="underline font-semibold"
                    >
                      Volver a auto
                    </button>
                  </div>
                )}
              </div>

              {/* Gastos Card */}
              <div className="p-4 rounded-2xl bg-white border border-slate-200 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-500">
                    Total Gastos ({formatMonthLabel(selectedMonth)})
                  </span>
                  <button
                    type="button"
                    onClick={() => setManualOverride('expenseTotal', effectiveExpenseTotal)}
                    className="text-[11px] text-rose-600 hover:underline flex items-center gap-1"
                  >
                    <Pencil className="w-3 h-3" /> Ajustar
                  </button>
                </div>
                <p className="text-2xl font-bold text-rose-600">{eur(effectiveExpenseTotal)}</p>
                {currentMonth.overrides.expenseTotal !== null && (
                  <div className="flex items-center justify-between text-[11px] text-amber-700 bg-amber-50 px-2 py-1 rounded-lg">
                    <span>Ajuste manual (Auto: {eur(autoExpenseTotal)})</span>
                    <button
                      type="button"
                      onClick={() => clearOverride('expenseTotal')}
                      className="underline font-semibold"
                    >
                      Volver a auto
                    </button>
                  </div>
                )}
              </div>

              {/* Saldo Card */}
              <div className="p-4 rounded-2xl bg-white border border-slate-200 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-500">
                    Saldo del mes (Ingresos - Gastos)
                  </span>
                  <button
                    type="button"
                    onClick={() => setManualOverride('saldoTotal', effectiveSaldoTotal)}
                    className="text-[11px] text-indigo-600 hover:underline flex items-center gap-1"
                  >
                    <Pencil className="w-3 h-3" /> Ajustar
                  </button>
                </div>
                <p
                  className={`text-2xl font-bold ${
                    effectiveSaldoTotal >= 0 ? 'text-indigo-600' : 'text-red-600'
                  }`}
                >
                  {eur(effectiveSaldoTotal)}
                </p>
                <p className="text-[11px] text-slate-400">
                  Sin arrastre del mes anterior
                </p>
                {currentMonth.overrides.saldoTotal !== null && (
                  <div className="flex items-center justify-between text-[11px] text-amber-700 bg-amber-50 px-2 py-1 rounded-lg">
                    <span>Ajuste manual (Auto: {eur(autoSaldoTotal)})</span>
                    <button
                      type="button"
                      onClick={() => clearOverride('saldoTotal')}
                      className="underline font-semibold"
                    >
                      Volver a auto
                    </button>
                  </div>
                )}
              </div>
            </section>

            {/* Section 1: INGRESOS */}
            <section className="p-4 rounded-2xl bg-white border border-slate-200 space-y-3">
              <h2 className="font-bold text-sm text-emerald-700">1. Ingresos</h2>
              <form
                onSubmit={(e) => handleAddItem('incomes', e)}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2 text-sm"
              >
                <input
                  type="text"
                  required
                  placeholder="Concepto"
                  value={incForm.concept}
                  onChange={(e) => setIncForm({ ...incForm, concept: e.target.value })}
                  className="sm:col-span-5 px-3 py-1.5 rounded-xl border border-slate-300"
                />
                <input
                  type="number"
                  min="1"
                  max="31"
                  placeholder="Día"
                  value={incForm.day}
                  onChange={(e) => setIncForm({ ...incForm, day: e.target.value })}
                  className="sm:col-span-2 px-3 py-1.5 rounded-xl border border-slate-300"
                />
                <input
                  type="number"
                  step="0.01"
                  placeholder="Cantidad"
                  value={incForm.quantity}
                  onChange={(e) => setIncForm({ ...incForm, quantity: e.target.value })}
                  className="sm:col-span-2 px-3 py-1.5 rounded-xl border border-slate-300"
                />
                <input
                  type="number"
                  step="0.01"
                  required
                  placeholder="Total (€)"
                  value={incForm.total}
                  onChange={(e) => setIncForm({ ...incForm, total: e.target.value })}
                  className="sm:col-span-2 px-3 py-1.5 rounded-xl border border-slate-300"
                />
                <button
                  type="submit"
                  className="sm:col-span-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl flex items-center justify-center py-1.5"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </form>

              <ItemsTable
                section="incomes"
                items={currentMonth.incomes}
                editingItem={editingItem}
                setEditingItem={setEditingItem}
                startEditItem={startEditItem}
                saveEditItem={saveEditItem}
                handleDeleteItem={handleDeleteItem}
              />
            </section>

            {/* Section 2: GASTOS */}
            <section className="p-4 rounded-2xl bg-white border border-slate-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-bold text-sm text-rose-700">2. Gastos</h2>
                <select
                  value={expenseCategoryFilter}
                  onChange={(e) => setExpenseCategoryFilter(e.target.value)}
                  className="text-xs px-2.5 py-1 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="all">Todos los subapartados</option>
                  {state.categories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <form
                onSubmit={(e) => handleAddItem('expenses', e)}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2 text-sm"
              >
                <input
                  type="text"
                  required
                  placeholder="Concepto"
                  value={expForm.concept}
                  onChange={(e) => setExpForm({ ...expForm, concept: e.target.value })}
                  className="sm:col-span-3 px-3 py-1.5 rounded-xl border border-slate-300"
                />
                <select
                  value={expForm.category}
                  onChange={(e) => setExpForm({ ...expForm, category: e.target.value })}
                  className="sm:col-span-3 px-3 py-1.5 rounded-xl border border-slate-300 bg-white"
                >
                  {state.categories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min="1"
                  max="31"
                  placeholder="Día"
                  value={expForm.day}
                  onChange={(e) => setExpForm({ ...expForm, day: e.target.value })}
                  className="sm:col-span-1 px-2 py-1.5 rounded-xl border border-slate-300"
                />
                <input
                  type="number"
                  step="0.01"
                  placeholder="Cant."
                  value={expForm.quantity}
                  onChange={(e) => setExpForm({ ...expForm, quantity: e.target.value })}
                  className="sm:col-span-2 px-3 py-1.5 rounded-xl border border-slate-300"
                />
                <input
                  type="number"
                  step="0.01"
                  required
                  placeholder="Total (€)"
                  value={expForm.total}
                  onChange={(e) => setExpForm({ ...expForm, total: e.target.value })}
                  className="sm:col-span-2 px-3 py-1.5 rounded-xl border border-slate-300"
                />
                <button
                  type="submit"
                  className="sm:col-span-1 bg-rose-600 hover:bg-rose-700 text-white rounded-xl flex items-center justify-center py-1.5"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </form>

              <ItemsTable
                section="expenses"
                showCategory
                categories={state.categories}
                items={visibleExpenses}
                editingItem={editingItem}
                setEditingItem={setEditingItem}
                startEditItem={startEditItem}
                saveEditItem={saveEditItem}
                handleDeleteItem={handleDeleteItem}
              />
            </section>

            {/* Section 3: SALDO (Apuntes editables del apartado) */}
            <section className="p-4 rounded-2xl bg-white border border-slate-200 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-bold text-sm text-indigo-700">3. Saldo (Apuntes / Ajustes)</h2>
                <span className="text-xs font-semibold text-indigo-600">
                  Saldo calculado del mes: {eur(effectiveSaldoTotal)}
                </span>
              </div>

              <form
                onSubmit={(e) => handleAddItem('saldoItems', e)}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2 text-sm"
              >
                <input
                  type="text"
                  required
                  placeholder="Concepto"
                  value={salForm.concept}
                  onChange={(e) => setSalForm({ ...salForm, concept: e.target.value })}
                  className="sm:col-span-5 px-3 py-1.5 rounded-xl border border-slate-300"
                />
                <input
                  type="number"
                  min="1"
                  max="31"
                  placeholder="Día"
                  value={salForm.day}
                  onChange={(e) => setSalForm({ ...salForm, day: e.target.value })}
                  className="sm:col-span-2 px-3 py-1.5 rounded-xl border border-slate-300"
                />
                <input
                  type="number"
                  step="0.01"
                  placeholder="Cantidad"
                  value={salForm.quantity}
                  onChange={(e) => setSalForm({ ...salForm, quantity: e.target.value })}
                  className="sm:col-span-2 px-3 py-1.5 rounded-xl border border-slate-300"
                />
                <input
                  type="number"
                  step="0.01"
                  required
                  placeholder="Total (€)"
                  value={salForm.total}
                  onChange={(e) => setSalForm({ ...salForm, total: e.target.value })}
                  className="sm:col-span-2 px-3 py-1.5 rounded-xl border border-slate-300"
                />
                <button
                  type="submit"
                  className="sm:col-span-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl flex items-center justify-center py-1.5"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </form>

              <ItemsTable
                section="saldoItems"
                items={currentMonth.saldoItems}
                editingItem={editingItem}
                setEditingItem={setEditingItem}
                startEditItem={startEditItem}
                saveEditItem={saveEditItem}
                handleDeleteItem={handleDeleteItem}
              />
            </section>
          </>
        )}

        {/* TAB 2: COMPARATIVA PAPEL VS BANCO */}
        {activeTab === 'comparativa' && (
          <section className="p-5 rounded-2xl bg-white border border-slate-200 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-bold text-base">
                  Comparativa mensual: Papel vs. Banco ({formatMonthLabel(selectedMonth)})
                </h2>
                <p className="text-xs text-slate-500">
                  Los datos de banco se pre-rellenan automáticamente desde la contabilidad del mes.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  updateMonth(selectedMonth, (m) => ({
                    ...m,
                    comparison: {
                      ...m.comparison,
                      bankExpenseOverride: null,
                      bankSavingsOverride: null,
                    },
                  }))
                }
                className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-medium flex items-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                Recargar banco automático
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Gasto */}
              <div className="p-4 rounded-xl border border-slate-200 space-y-3">
                <h3 className="font-semibold text-sm text-rose-700">Gastos del mes</h3>
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Gasto papel (€)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={currentMonth.comparison.paperExpense}
                      onChange={(e) =>
                        updateMonth(selectedMonth, (m) => ({
                          ...m,
                          comparison: { ...m.comparison, paperExpense: e.target.value },
                        }))
                      }
                      placeholder="0.00"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">
                      Gasto banco (€){' '}
                      {currentMonth.comparison.bankExpenseOverride !== null ? '(manual)' : '(auto)'}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={bankExpenseVal}
                      onChange={(e) =>
                        updateMonth(selectedMonth, (m) => ({
                          ...m,
                          comparison: {
                            ...m.comparison,
                            bankExpenseOverride: e.target.value === '' ? null : Number(e.target.value),
                          },
                        }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-300"
                    />
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 flex justify-between text-xs font-semibold">
                  <span>Diferencia (Papel - Banco):</span>
                  <span
                    className={
                      Math.abs(paperExpenseVal - bankExpenseVal) < 0.01
                        ? 'text-emerald-600'
                        : 'text-amber-600'
                    }
                  >
                    {eur(paperExpenseVal - bankExpenseVal)}
                  </span>
                </div>
              </div>

              {/* Ahorro */}
              <div className="p-4 rounded-xl border border-slate-200 space-y-3">
                <h3 className="font-semibold text-sm text-indigo-700">Ahorro del mes</h3>
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Ahorro papel (€)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={currentMonth.comparison.paperSavings}
                      onChange={(e) =>
                        updateMonth(selectedMonth, (m) => ({
                          ...m,
                          comparison: { ...m.comparison, paperSavings: e.target.value },
                        }))
                      }
                      placeholder="0.00"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">
                      Ahorro banco (€){' '}
                      {currentMonth.comparison.bankSavingsOverride !== null ? '(manual)' : '(auto)'}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={bankSavingsVal}
                      onChange={(e) =>
                        updateMonth(selectedMonth, (m) => ({
                          ...m,
                          comparison: {
                            ...m.comparison,
                            bankSavingsOverride: e.target.value === '' ? null : Number(e.target.value),
                          },
                        }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-300"
                    />
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 flex justify-between text-xs font-semibold">
                  <span>Diferencia (Papel - Banco):</span>
                  <span
                    className={
                      Math.abs(paperSavingsVal - bankSavingsVal) < 0.01
                        ? 'text-emerald-600'
                        : 'text-amber-600'
                    }
                  >
                    {eur(paperSavingsVal - bankSavingsVal)}
                  </span>
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1">
                Notas para explicar descuadres
              </label>
              <textarea
                rows={4}
                value={currentMonth.comparison.notes}
                onChange={(e) =>
                  updateMonth(selectedMonth, (m) => ({
                    ...m,
                    comparison: { ...m.comparison, notes: e.target.value },
                  }))
                }
                placeholder="Ej. Un recibo domiciliado pasó el día 2 del mes siguiente..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
              />
            </div>
          </section>
        )}

        {/* TAB 3: SUBAPARTADOS DE GASTOS */}
        {activeTab === 'categorias' && (
          <section className="p-5 rounded-2xl bg-white border border-slate-200 space-y-4">
            <h2 className="font-bold text-base">Subapartados de Gastos</h2>

            <form onSubmit={handleAddCategory} className="flex gap-2">
              <input
                type="text"
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                placeholder="Nuevo subapartado..."
                className="flex-1 px-3 py-2 rounded-xl border border-slate-300 text-sm"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" /> Añadir
              </button>
            </form>

            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
              {state.categories.map((cat) => (
                <div key={cat} className="p-3 flex items-center justify-between gap-2 text-sm">
                  {editingCat === cat ? (
                    <div className="flex-1 flex gap-2">
                      <input
                        type="text"
                        value={editingCatValue}
                        onChange={(e) => setEditingCatValue(e.target.value)}
                        className="flex-1 px-2.5 py-1 rounded-lg border border-slate-300"
                      />
                      <button
                        type="button"
                        onClick={() => handleRenameCategory(cat)}
                        className="p-1.5 rounded-lg bg-emerald-600 text-white"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingCat(null)}
                        className="p-1.5 rounded-lg border border-slate-300"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <span className="font-medium">{cat}</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCat(cat);
                            setEditingCatValue(cat);
                          }}
                          className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteCategory(cat)}
                          className="p-1.5 rounded-lg hover:bg-red-50 text-red-600"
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

        {/* TAB 4: EXPORTACIÓN POR RANGO DE FECHAS */}
        {activeTab === 'exportar' && (
          <section className="space-y-4">
            <div className="no-print p-5 rounded-2xl bg-white border border-slate-200 flex flex-wrap items-end gap-3">
              <div>
                <label className="block text-xs text-slate-500 mb-1">Fecha inicio</label>
                <input
                  type="date"
                  value={exportStart}
                  onChange={(e) => setExportStart(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Fecha fin</label>
                <input
                  type="date"
                  value={exportEnd}
                  onChange={(e) => setExportEnd(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <button
                type="button"
                onClick={handleExportCSV}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium flex items-center gap-1.5"
              >
                <FileSpreadsheet className="w-4 h-4" /> Exportar CSV / Excel
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium flex items-center gap-1.5"
              >
                <Printer className="w-4 h-4" /> Imprimir / Guardar PDF
              </button>
            </div>

            {/* Vista imprimible PDF */}
            <div className="p-6 rounded-2xl bg-white border border-slate-200 space-y-5">
              <div>
                <h2 className="text-lg font-bold">
                  Informe Contable del Hogar ({exportStart} a {exportEnd})
                </h2>
                <p className="text-xs text-slate-500">
                  Ingresos: {eur(rangeReport.totalInc)} · Gastos: {eur(rangeReport.totalExp)} ·
                  Saldo: {eur(rangeReport.saldo)}
                </p>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-300 text-left">
                      <th className="py-2 pr-2">Fecha</th>
                      <th className="py-2 pr-2">Apartado</th>
                      <th className="py-2 pr-2">Subapartado</th>
                      <th className="py-2 pr-2">Concepto</th>
                      <th className="py-2 pr-2 text-right">Cant.</th>
                      <th className="py-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rangeReport.rows.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-4 text-center text-slate-400">
                          No hay movimientos en este rango de fechas.
                        </td>
                      </tr>
                    ) : (
                      rangeReport.rows.map((r) => (
                        <tr key={`${r.section}-${r.id}`} className="border-b border-slate-100">
                          <td className="py-1.5 pr-2">{r.date}</td>
                          <td className="py-1.5 pr-2">{r.section}</td>
                          <td className="py-1.5 pr-2">{r.category}</td>
                          <td className="py-1.5 pr-2">{r.concept}</td>
                          <td className="py-1.5 pr-2 text-right">{r.quantity}</td>
                          <td className="py-1.5 text-right font-medium">{eur(r.total)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="space-y-2">
                <h3 className="font-bold text-sm">Comparativa Papel vs. Banco</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-300 text-left">
                        <th className="py-2 pr-2">Mes</th>
                        <th className="py-2 pr-2 text-right">Gasto Papel</th>
                        <th className="py-2 pr-2 text-right">Gasto Banco</th>
                        <th className="py-2 pr-2 text-right">Dif. Gasto</th>
                        <th className="py-2 pr-2 text-right">Ahorro Papel</th>
                        <th className="py-2 pr-2 text-right">Ahorro Banco</th>
                        <th className="py-2 pr-2 text-right">Dif. Ahorro</th>
                        <th className="py-2">Notas</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rangeReport.comparisons.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-3 text-center text-slate-400">
                            Sin comparativas para este rango.
                          </td>
                        </tr>
                      ) : (
                        rangeReport.comparisons.map((c) => (
                          <tr key={c.month} className="border-b border-slate-100">
                            <td className="py-1.5 pr-2 font-medium">{c.month}</td>
                            <td className="py-1.5 pr-2 text-right">{eur(c.paperExpense)}</td>
                            <td className="py-1.5 pr-2 text-right">{eur(c.bankExpense)}</td>
                            <td className="py-1.5 pr-2 text-right">{eur(c.diffExpense)}</td>
                            <td className="py-1.5 pr-2 text-right">{eur(c.paperSavings)}</td>
                            <td className="py-1.5 pr-2 text-right">{eur(c.bankSavings)}</td>
                            <td className="py-1.5 pr-2 text-right">{eur(c.diffSavings)}</td>
                            <td className="py-1.5">{c.notes}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

function ItemsTable({
  section,
  items,
  showCategory = false,
  categories = [],
  editingItem,
  setEditingItem,
  startEditItem,
  saveEditItem,
  handleDeleteItem,
}) {
  if (!items.length) {
    return <p className="text-xs text-slate-400 py-2">No hay apuntes registrados este mes.</p>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm border-collapse">
        <thead>
          <tr className="border-b border-slate-200 text-xs text-slate-500 text-left">
            <th className="py-2 pr-2">Concepto</th>
            {showCategory && <th className="py-2 pr-2">Subapartado</th>}
            <th className="py-2 pr-2">Día</th>
            <th className="py-2 pr-2 text-right">Cantidad</th>
            <th className="py-2 pr-2 text-right">Total (€)</th>
            <th className="py-2 text-right w-20">Acciones</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const isEditing = editingItem?.section === section && editingItem?.id === item.id;
            return (
              <tr key={item.id} className="border-b border-slate-100">
                {isEditing ? (
                  <>
                    <td className="py-1.5 pr-2">
                      <input
                        type="text"
                        value={editingItem.data.concept}
                        onChange={(e) =>
                          setEditingItem((p) => ({
                            ...p,
                            data: { ...p.data, concept: e.target.value },
                          }))
                        }
                        className="w-full px-2 py-1 rounded border border-slate-300 text-xs"
                      />
                    </td>
                    {showCategory && (
                      <td className="py-1.5 pr-2">
                        <select
                          value={editingItem.data.category || ''}
                          onChange={(e) =>
                            setEditingItem((p) => ({
                              ...p,
                              data: { ...p.data, category: e.target.value },
                            }))
                          }
                          className="w-full px-2 py-1 rounded border border-slate-300 text-xs bg-white"
                        >
                          {categories.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </td>
                    )}
                    <td className="py-1.5 pr-2">
                      <input
                        type="number"
                        min="1"
                        max="31"
                        value={editingItem.data.day}
                        onChange={(e) =>
                          setEditingItem((p) => ({
                            ...p,
                            data: { ...p.data, day: e.target.value },
                          }))
                        }
                        className="w-16 px-2 py-1 rounded border border-slate-300 text-xs"
                      />
                    </td>
                    <td className="py-1.5 pr-2">
                      <input
                        type="number"
                        step="0.01"
                        value={editingItem.data.quantity}
                        onChange={(e) =>
                          setEditingItem((p) => ({
                            ...p,
                            data: { ...p.data, quantity: e.target.value },
                          }))
                        }
                        className="w-20 px-2 py-1 rounded border border-slate-300 text-xs text-right"
                      />
                    </td>
                    <td className="py-1.5 pr-2">
                      <input
                        type="number"
                        step="0.01"
                        value={editingItem.data.total}
                        onChange={(e) =>
                          setEditingItem((p) => ({
                            ...p,
                            data: { ...p.data, total: e.target.value },
                          }))
                        }
                        className="w-24 px-2 py-1 rounded border border-slate-300 text-xs text-right"
                      />
                    </td>
                    <td className="py-1.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={saveEditItem}
                        className="p-1 text-emerald-600 hover:bg-emerald-50 rounded"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingItem(null)}
                        className="p-1 text-slate-500 hover:bg-slate-100 rounded"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </td>
                  </>
                ) : (
                  <>
                    <td className="py-2 pr-2 font-medium">{item.concept}</td>
                    {showCategory && (
                      <td className="py-2 pr-2">
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                          {item.category}
                        </span>
                      </td>
                    )}
                    <td className="py-2 pr-2 text-slate-500">{item.day}</td>
                    <td className="py-2 pr-2 text-right text-slate-600">{item.quantity}</td>
                    <td className="py-2 pr-2 text-right font-semibold">{eur(item.total)}</td>
                    <td className="py-2 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => startEditItem(section, item)}
                        className="p-1 text-slate-500 hover:bg-slate-100 rounded"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteItem(section, item.id)}
                        className="p-1 text-red-500 hover:bg-red-50 rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}