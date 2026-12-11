import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AccountStatus,
  AccountType,
  AppSettings,
  AppState,
  AutoRule,
  BankAccount,
  BiometricConfig,
  CaixinhaBox,
  CaixinhaMovement,
  CategoryRow,
  ChatMessage,
  CreditCardAccount,
  CreditCardPurchase,
  NavTab,
  RecurringBill,
  SavingsGoal,
  TransactionEntry,
  UserProfile,
} from './types/finance';
import {
  createCleanAppState,
  createDemo2026AppState,
  MAX_BANK_ACCOUNTS,
  MONTH_NAMES_SHORT,
} from './data/initialData';
import {
  computeAlerts,
  computeMatrixTotals,
  computeUpcomingCashflowAlerts,
  isDeduplicatedEntry,
} from './utils/financeEngine';
import { sendCashflowAlertNotification } from './utils/permissions';
import { computeCreditCardSummary, getInvoiceMonthKey } from './utils/creditCardsEngine';
import {
  AutoBackupStatus,
  createBackupSnapshotAndPersist,
  getAutoBackupStatus,
  hasOperationalDataForBackup,
  markBackupDirty,
  runAutoBackupIfDue,
} from './utils/backup';
import { clearLocalVaultCache, saveCadastralDraft, saveLocalVaultCache } from './utils/localVault';
import {
  clearActiveSessionOnLogout,
  persistActiveSessionForUser,
  restoreActiveUserSession,
  syncVaultState,
  uploadServerBackupSnapshot,
} from './utils/vaultApi';
import { migrateAppStateRetroactively } from './utils/stateMigration';
import {
  loadStoredLanguage,
  saveStoredLanguage,
} from './utils/i18n';
import {
  TableProperties,
  PlusCircle,
  CreditCard,
  Settings as SettingsIcon,
  RotateCcw,
  X,
} from 'lucide-react';
import { OfflineIndicator } from './components/PWAInstallButton';
import {
  AuthenticatedSessionPayload,
  AuthOnboardingScreen,
} from './components/AuthOnboardingScreen';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { MatrixGridView } from './components/MatrixGridView';
import { TimelineView } from './components/TimelineView';
import { CreditCardsView } from './components/CreditCardsView';
import { AccountsSecurityView } from './components/AccountsSecurityView';
import { InvestmentSimulatorView } from './components/InvestmentSimulatorView';
import { AssistantChatView } from './components/AssistantChatView';
import { DownloadCenterView } from './components/DownloadCenterView';
import { SettingsView } from './components/SettingsView';
import { CellDetailDrawer } from './components/CellDetailDrawer';
import { NewEntryModal } from './components/NewEntryModal';
import { LockScreenModal } from './components/LockScreenModal';
import { ValidatedImportRow } from './utils/spreadsheetReports';

interface AuthSession {
  token: string;
  cpfId: string;
  profile: UserProfile;
  biometric: BiometricConfig;
}

function normalizeRestoredState(rawState?: Partial<AppState> | null): AppState {
  return migrateAppStateRetroactively(rawState);
}

function getBackupDataSignature(s: AppState): string {
  return JSON.stringify([
    s.entries,
    s.rows,
    s.accounts,
    s.creditCards ?? [],
    s.cardPurchases ?? [],
    s.paidCardInvoices ?? {},
    s.caixinhas ?? [],
    s.caixinhaMovements ?? [],
    s.goals,
    s.recurringBills ?? [],
  ]);
}

export default function App() {
  const [sessionRestoring, setSessionRestoring] = useState(true);
  const [authSession, setAuthSession] = useState<AuthSession | null>(null);
  const [state, setState] = useState<AppState>(() => createCleanAppState());
  const [activeTab, setActiveTab] = useState<NavTab>('matrix');
  const [settingsSubTab, setSettingsSubTab] = useState<
    'monitoring' | 'goals' | 'grid' | 'security'
  >('monitoring');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [newEntryModalOpen, setNewEntryModalOpen] = useState(false);
  const [newEntryFlowType, setNewEntryFlowType] = useState<'income' | 'expense' | undefined>(
    undefined
  );
  const [newEntryVoiceAutoStart, setNewEntryVoiceAutoStart] = useState(false);
  const [cardPurchaseTrigger, setCardPurchaseTrigger] = useState(0);
  const [selectedCell, setSelectedCell] = useState<{ rowId: string; month: number } | null>(null);
  const [isLocked, setIsLocked] = useState(false);
  const [autoBackupStatus, setAutoBackupStatus] = useState<AutoBackupStatus | null>(null);
  const [undoToast, setUndoToast] = useState<{
    id: string;
    label: string;
    restore: () => void;
  } | null>(null);

  const syncTimeoutRef = useRef<number | null>(null);
  const undoTimerRef = useRef<number | null>(null);
  const skipNextSyncRef = useRef(false);
  const lastBackupDataSigRef = useRef<string>('');
  const stateRef = useRef(state);
  stateRef.current = state;

  const triggerUndoToast = (label: string, restore: () => void) => {
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
    }
    const toastId = `undo-${Date.now()}`;
    setUndoToast({ id: toastId, label, restore });
    undoTimerRef.current = window.setTimeout(() => {
      setUndoToast((cur) => (cur?.id === toastId ? null : cur));
    }, 6500);
  };

  // Preserva usuário ativo e dados migrados ao abrir ou atualizar o app/PWA sem exigir recriar conta
  useEffect(() => {
    let active = true;
    restoreActiveUserSession()
      .then((restored) => {
        if (!active || !restored) return;
        const normalized = normalizeRestoredState(restored.appState);
        skipNextSyncRef.current = true;
        lastBackupDataSigRef.current = getBackupDataSignature(normalized);
        setState(normalized);
        setAuthSession({
          token: restored.token,
          cpfId: restored.cpfId,
          profile: restored.profile,
          biometric: restored.biometric,
        });
        setIsLocked(false);
      })
      .catch(() => {
        // Fallback silencioso para tela de autenticação caso não haja cofre prévio
      })
      .finally(() => {
        if (active) setSessionRestoring(false);
      });

    return () => {
      active = false;
    };
  }, []);

  // Theme class sync (light default, dark optional)
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', state.settings.theme === 'dark');
  }, [state.settings.theme]);

  // Language persistence & document lang attribute sync
  useEffect(() => {
    saveStoredLanguage(state.settings.language);
  }, [state.settings.language]);

  // Persist to IndexedDB cache + Server Vault (debounced) whenever authenticated state updates
  useEffect(() => {
    if (!authSession) return;
    void saveLocalVaultCache(authSession.cpfId, state);

    if (skipNextSyncRef.current) {
      skipNextSyncRef.current = false;
      lastBackupDataSigRef.current = getBackupDataSignature(state);
      return;
    }

    const currentSig = getBackupDataSignature(state);
    if (currentSig !== lastBackupDataSigRef.current) {
      lastBackupDataSigRef.current = currentSig;
      if (hasOperationalDataForBackup(state)) {
        markBackupDirty(authSession.cpfId);
      }
    }

    if (syncTimeoutRef.current !== null) {
      window.clearTimeout(syncTimeoutRef.current);
    }

    const tokenSnapshot = authSession.token;
    const stateSnapshot = state;
    syncTimeoutRef.current = window.setTimeout(() => {
      void syncVaultState(tokenSnapshot, stateSnapshot);
    }, 350);

    return () => {
      if (syncTimeoutRef.current !== null) {
        window.clearTimeout(syncTimeoutRef.current);
      }
    };
  }, [state, authSession]);

  // Auto-Lock timer when authenticated
  useEffect(() => {
    if (!authSession || isLocked) return;
    const ms = Math.max(1, state.settings.autoLockMinutes) * 60 * 1000;
    let timer = window.setTimeout(() => setIsLocked(true), ms);

    const resetTimer = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setIsLocked(true), ms);
    };

    window.addEventListener('pointerdown', resetTimer);
    window.addEventListener('keydown', resetTimer);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', resetTimer);
      window.removeEventListener('keydown', resetTimer);
    };
  }, [authSession, state.settings.autoLockMinutes, isLocked]);

  // Auto-Lock immediately when app goes to background / tab minimized / screen locked
  useEffect(() => {
    if (!authSession || !state.settings.lockOnBackground || isLocked) return;

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        setIsLocked(true);
      }
    };
    const handleBackgroundEvent = () => {
      setIsLocked(true);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    document.addEventListener('pause', handleBackgroundEvent);
    window.addEventListener('pagehide', handleBackgroundEvent);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      document.removeEventListener('pause', handleBackgroundEvent);
      window.removeEventListener('pagehide', handleBackgroundEvent);
    };
  }, [authSession, state.settings.lockOnBackground, isLocked]);

  // 24-hour Automatic Backup Scheduler (IndexedDB + Authenticated Server Vault)
  useEffect(() => {
    if (!authSession) {
      setAutoBackupStatus(null);
      return;
    }

    const executeCheck = async () => {
      try {
        const res = await runAutoBackupIfDue(
          authSession.cpfId,
          stateRef.current,
          authSession.profile,
          (sanitizedState, source) =>
            uploadServerBackupSnapshot(authSession.token, sanitizedState, source)
        );
        setAutoBackupStatus(res.status);
      } catch {
        const fallback = await getAutoBackupStatus(authSession.cpfId);
        setAutoBackupStatus(fallback);
      }
    };

    void executeCheck();
    const interval = window.setInterval(() => {
      void executeCheck();
    }, 5 * 60 * 1000);

    return () => window.clearInterval(interval);
  }, [authSession]);

  const totals = useMemo(
    () => computeMatrixTotals(state.rows, state.entries, state.settings.activeYear),
    [state.rows, state.entries, state.settings.activeYear]
  );

  const alerts = useMemo(
    () => computeAlerts(state.rows, state.entries, totals, state.settings),
    [state.rows, state.entries, totals, state.settings]
  );

  // Dispatch daily deduplicated local/browser notifications for due/upcoming cashflow alerts
  useEffect(() => {
    if (!authSession || isLocked || state.settings.notificationsEnabled === false) return;
    const upcoming = computeUpcomingCashflowAlerts({
      recurringBills: state.recurringBills ?? [],
      entries: state.entries,
      creditCards: state.creditCards ?? [],
      cardPurchases: state.cardPurchases ?? [],
      paidCardInvoices: state.paidCardInvoices ?? {},
      rows: state.rows,
      year: state.settings.activeYear,
      focusMonth: state.settings.focusMonth ?? new Date().getMonth(),
      leadDays: state.settings.alertLeadDays ?? 3,
    });
    upcoming.slice(0, 4).forEach((item) => {
      const prefix =
        item.kind === 'income'
          ? 'Recebimento previsto'
          : item.urgency === 'overdue'
          ? 'Débito vencido'
          : item.urgency === 'today'
          ? 'Vence hoje'
          : `Vence em ${item.daysDiff} dia(s)`;
      const formattedAmt = new Intl.NumberFormat('pt-BR', {
        style: 'currency',
        currency: 'BRL',
      }).format(item.amount);
      void sendCashflowAlertNotification(
        `${prefix}: ${item.title}`,
        `${item.categoryLabel} · ${formattedAmt} (Dia ${String(item.day).padStart(2, '0')})`,
        item.id
      );
    });
  }, [
    authSession,
    isLocked,
    state.settings.notificationsEnabled,
    state.settings.alertLeadDays,
    state.settings.activeYear,
    state.settings.focusMonth,
    state.recurringBills,
    state.entries,
    state.creditCards,
    state.cardPurchases,
    state.paidCardInvoices,
    state.rows,
  ]);

  const handleAuthenticated = (payload: AuthenticatedSessionPayload) => {
    const normalized = normalizeRestoredState(payload.appState);
    skipNextSyncRef.current = true;
    lastBackupDataSigRef.current = getBackupDataSignature(normalized);
    setState(normalized);
    setAuthSession({
      token: payload.token,
      cpfId: payload.cpfId,
      profile: payload.profile,
      biometric: payload.biometric,
    });
    void persistActiveSessionForUser(payload.cpfId);
    saveCadastralDraft({
      fullName: payload.profile.fullName,
      birthDate: payload.profile.birthDate,
      email: payload.profile.email,
      phone: payload.profile.phone,
      username: payload.profile.username,
      kycDocumentType: payload.profile.kycDocumentType,
      kycDocumentLast4: payload.profile.kycDocumentLast4,
    });
    setActiveTab('matrix');
    setIsLocked(false);
    setSessionRestoring(false);
    setSelectedCell(null);
  };

  const handleLogout = () => {
    if (syncTimeoutRef.current !== null) {
      window.clearTimeout(syncTimeoutRef.current);
    }
    void clearActiveSessionOnLogout();
    setAuthSession(null);
    setState(createCleanAppState());
    setIsLocked(false);
    setSelectedCell(null);
    setNewEntryModalOpen(false);
    setMobileMenuOpen(false);
    setActiveTab('matrix');
  };

  const handleTestReinstallRecovery = async () => {
    if (!authSession) return;
    const currentCpfId = authSession.cpfId;
    const tokenSnapshot = authSession.token;
    const stateSnapshot = state;

    // Garante flush final no servidor/cofre antes de simular desinstalação local
    try {
      await syncVaultState(tokenSnapshot, stateSnapshot);
    } catch {
      // Ignore
    }

    await clearLocalVaultCache(currentCpfId);
    handleLogout();
  };

  if (sessionRestoring && !authSession) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#090D16] text-white px-6 text-center gap-3">
        <div className="h-10 w-10 rounded-2xl bg-[#111827] border border-[#C9A86A]/40 flex items-center justify-center">
          <div className="h-4 w-4 rounded-full border-2 border-[#C9A86A] border-t-transparent animate-spin" />
        </div>
        <p className="text-sm font-semibold tracking-wide text-slate-200">ORBE Finanças</p>
        <p className="text-xs text-slate-400">Restaurando seu cofre local...</p>
      </div>
    );
  }

  if (!authSession) {
    const authLang = loadStoredLanguage();
    return (
      <>
        <AuthOnboardingScreen key={authLang} language={authLang} onAuthenticated={handleAuthenticated} />
        <OfflineIndicator language={authLang} />
      </>
    );
  }

  const updateSettings = (patch: Partial<AppSettings>) => {
    if (patch.language) {
      saveStoredLanguage(patch.language);
    }
    setState((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }));
  };

  const handleAddEntry = (
    entry: Omit<TransactionEntry, 'id' | 'createdAt'>,
    options?: { cardInstallments?: number }
  ) => {
    const nowIso = new Date().toISOString();
    const newEntryId = `ent-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    setState((prev) => {
      const matchedRow = prev.rows.find((r) => r.id === entry.rowId);
      const isIncome = matchedRow?.block === 'income';
      const isCreditExpense = !isIncome && entry.paymentMethod === 'credit';

      let linkedPurchase: CreditCardPurchase | null = null;
      if (isCreditExpense && entry.creditCardId) {
        const installments = Math.min(
          24,
          Math.max(1, Math.trunc(options?.cardInstallments ?? entry.installmentTotal ?? 1))
        );
        const purchaseDate = `${String(entry.year).padStart(4, '0')}-${String(
          entry.month + 1
        ).padStart(2, '0')}-${String(entry.day).padStart(2, '0')}`;
        linkedPurchase = {
          id: `cp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          cardId: entry.creditCardId,
          description: entry.description || entry.merchant || matchedRow?.name || 'Compra no Cartão',
          totalAmount: Number(entry.amount.toFixed(2)),
          installments,
          purchaseDate,
          category: matchedRow?.name ?? 'Outros',
          createdAt: nowIso,
        };
      }

      const newItem: TransactionEntry = {
        ...entry,
        id: newEntryId,
        createdAt: nowIso,
        accountId: isCreditExpense ? 'manual' : entry.accountId,
        linkedCardPurchaseId: linkedPurchase?.id ?? entry.linkedCardPurchaseId,
      };

      // Apenas pagamentos à vista (Pix, Débito, Dinheiro, Transferência) já efetivados alteram o saldo da conta bancária.
      let nextAccounts = prev.accounts;
      if (
        !isCreditExpense &&
        newItem.status === 'paid' &&
        !isDeduplicatedEntry(newItem) &&
        newItem.accountId &&
        newItem.accountId !== 'manual' &&
        matchedRow
      ) {
        const delta =
          matchedRow.block === 'income' ? newItem.amount : -newItem.amount;
        nextAccounts = prev.accounts.map((acc) =>
          acc.id === newItem.accountId &&
          acc.status === 'active' &&
          acc.type !== 'Cartão de Crédito'
            ? {
                ...acc,
                balance: Number((acc.balance + delta).toFixed(2)),
                lastSync: nowIso,
              }
            : acc
        );
      }

      return {
        ...prev,
        accounts: nextAccounts,
        entries: [...prev.entries, newItem],
        cardPurchases: linkedPurchase
          ? [...(prev.cardPurchases ?? []), linkedPurchase]
          : prev.cardPurchases,
      };
    });
  };

  const handleUpdateEntry = (id: string, patch: Partial<TransactionEntry>) => {
    const nowIso = new Date().toISOString();
    setState((prev) => {
      const existing = prev.entries.find((e) => e.id === id);
      if (!existing) return prev;
      const updated: TransactionEntry = { ...existing, ...patch };
      const oldRow = prev.rows.find((r) => r.id === existing.rowId);
      const newRow = prev.rows.find((r) => r.id === updated.rowId);

      const getBankEffect = (
        item: TransactionEntry,
        row: CategoryRow | undefined
      ): { accountId: string; delta: number } | null => {
        if (
          !row ||
          item.status !== 'paid' ||
          item.paymentMethod === 'credit' ||
          isDeduplicatedEntry(item) ||
          !item.accountId ||
          item.accountId === 'manual'
        ) {
          return null;
        }
        return {
          accountId: item.accountId,
          delta: row.block === 'income' ? item.amount : -item.amount,
        };
      };

      const oldEff = getBankEffect(existing, oldRow);
      const newEff = getBankEffect(updated, newRow);
      let nextAccounts = prev.accounts;
      if (oldEff || newEff) {
        nextAccounts = prev.accounts.map((acc) => {
          if (acc.status !== 'active' || acc.type === 'Cartão de Crédito') return acc;
          let bal = acc.balance;
          if (oldEff && oldEff.accountId === acc.id) bal -= oldEff.delta;
          if (newEff && newEff.accountId === acc.id) bal += newEff.delta;
          if (bal === acc.balance) return acc;
          return { ...acc, balance: Number(bal.toFixed(2)), lastSync: nowIso };
        });
      }

      return {
        ...prev,
        accounts: nextAccounts,
        entries: prev.entries.map((e) => (e.id === id ? updated : e)),
      };
    });
  };

  const handleDeleteEntry = (id: string) => {
    const snapshot = stateRef.current;
    const removed = snapshot.entries.find((e) => e.id === id);
    if (!removed) return;

    const removedRow = snapshot.rows.find((r) => r.id === removed.rowId);
    const linkedPurchase = removed.linkedCardPurchaseId
      ? (snapshot.cardPurchases ?? []).find((p) => p.id === removed.linkedCardPurchaseId)
      : undefined;

    const nowIso = new Date().toISOString();
    const shouldAdjustBank =
      removed.status === 'paid' &&
      removed.paymentMethod !== 'credit' &&
      removed.accountId &&
      removed.accountId !== 'manual' &&
      (removed.entryNature === 'invoice_payment' ||
        (!isDeduplicatedEntry(removed) && Boolean(removedRow)));

    const revertDelta = shouldAdjustBank
      ? removedRow?.block === 'income'
        ? -removed.amount
        : removed.amount
      : 0;

    setState((prev) => {
      const nextPaidInvoices =
        removed.entryNature === 'invoice_payment' && removed.linkedInvoiceKey
          ? { ...(prev.paidCardInvoices ?? {}), [removed.linkedInvoiceKey]: false }
          : prev.paidCardInvoices;

      return {
        ...prev,
        accounts:
          revertDelta !== 0
            ? prev.accounts.map((acc) =>
                acc.id === removed.accountId &&
                acc.status === 'active' &&
                acc.type !== 'Cartão de Crédito'
                  ? {
                      ...acc,
                      balance: Number((acc.balance + revertDelta).toFixed(2)),
                      lastSync: nowIso,
                    }
                  : acc
              )
            : prev.accounts,
        entries: prev.entries.filter((e) => e.id !== id),
        cardPurchases: linkedPurchase
          ? (prev.cardPurchases ?? []).filter((p) => p.id !== linkedPurchase.id)
          : prev.cardPurchases,
        paidCardInvoices: nextPaidInvoices,
      };
    });

    triggerUndoToast(`Lançamento "${removed.merchant || removed.description}" removido`, () => {
      const undoNow = new Date().toISOString();
      setState((prev) => ({
        ...prev,
        accounts:
          revertDelta !== 0
            ? prev.accounts.map((acc) =>
                acc.id === removed.accountId &&
                acc.status === 'active' &&
                acc.type !== 'Cartão de Crédito'
                  ? {
                      ...acc,
                      balance: Number((acc.balance - revertDelta).toFixed(2)),
                      lastSync: undoNow,
                    }
                  : acc
              )
            : prev.accounts,
        entries: prev.entries.some((e) => e.id === removed.id)
          ? prev.entries
          : [...prev.entries, removed],
        cardPurchases:
          linkedPurchase && !(prev.cardPurchases ?? []).some((p) => p.id === linkedPurchase.id)
            ? [...(prev.cardPurchases ?? []), linkedPurchase]
            : prev.cardPurchases,
        paidCardInvoices:
          removed.entryNature === 'invoice_payment' && removed.linkedInvoiceKey
            ? { ...(prev.paidCardInvoices ?? {}), [removed.linkedInvoiceKey]: true }
            : prev.paidCardInvoices,
      }));
    });
  };

  const handleDuplicateEntryById = (id: string) => {
    const source = stateRef.current.entries.find((e) => e.id === id);
    if (!source) return;
    handleAddEntry(
      {
        rowId: source.rowId,
        year: source.year,
        month: source.month,
        day: source.day,
        amount: source.amount,
        description: source.description,
        merchant: source.merchant,
        paymentMethod: source.paymentMethod,
        entryNature: source.entryNature,
        creditCardId: source.creditCardId,
        installments: source.installments,
        installmentCurrent: source.installmentCurrent,
        installmentTotal: source.installmentTotal,
        accountId: source.accountId,
        source: 'manual',
        status: source.status,
        note: source.note,
      },
      source.paymentMethod === 'credit' && source.creditCardId
        ? { cardInstallments: source.installmentTotal ?? 1 }
        : undefined
    );
  };

  const handleReplaceCellTotal = (rowId: string, month: number, newTotal: number, note?: string) => {
    setState((prev) => {
      const year = prev.settings.activeYear;
      const row = prev.rows.find((r) => r.id === rowId);
      const remaining = prev.entries.filter(
        (e) => !(e.rowId === rowId && e.month === month && e.year === year)
      );
      if (newTotal <= 0) {
        return { ...prev, entries: remaining };
      }
      const replacement: TransactionEntry = {
        id: `ent-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        rowId,
        year,
        month,
        day: 15,
        amount: newTotal,
        description: `${row?.name ?? 'Lançamento'} · ${MONTH_NAMES_SHORT[month]}/${year}`,
        merchant: row?.name ?? 'Ajuste Direto',
        paymentMethod: row?.id.includes('cartao') ? 'credit' : 'debit',
        accountId: 'manual',
        source: 'manual',
        status: month === 11 ? 'projected' : 'paid',
        note,
        createdAt: new Date().toISOString(),
      };
      return {
        ...prev,
        entries: [...remaining, replacement],
      };
    });
  };

  const handleAddRow = (row: Omit<CategoryRow, 'id' | 'order'>): CategoryRow => {
    const cleanName = row.name.trim().toUpperCase();
    const existingBlockRows = stateRef.current.rows.filter((r) => r.block === row.block);
    const maxOrder = existingBlockRows.reduce((m, r) => Math.max(m, r.order), 0);
    const newRow: CategoryRow = {
      id: `row-${row.block}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      block: row.block,
      name: cleanName,
      color: row.color,
      icon: row.icon,
      order: maxOrder + 1,
      hidden: row.hidden,
      alertLimit: row.alertLimit,
      alertPctThreshold: row.alertPctThreshold,
      isRecurring: row.isRecurring,
    };
    setState((prev) => {
      const blockRows = prev.rows.filter((r) => r.block === row.block);
      const prevMaxOrder = blockRows.reduce((m, r) => Math.max(m, r.order), 0);
      const syncedRow: CategoryRow = {
        ...newRow,
        order: prevMaxOrder + 1,
      };
      return { ...prev, rows: [...prev.rows, syncedRow] };
    });
    return newRow;
  };

  const handleUpdateRow = (rowId: string, patch: Partial<CategoryRow>) => {
    setState((prev) => ({
      ...prev,
      rows: prev.rows.map((r) => (r.id === rowId ? { ...r, ...patch } : r)),
    }));
  };

  const handleDeleteRow = (rowId: string) => {
    const snapshot = stateRef.current;
    const removedRow = snapshot.rows.find((r) => r.id === rowId);
    if (!removedRow) return;

    const removedEntries = snapshot.entries.filter((e) => e.rowId === rowId);
    const removedRules = snapshot.rules.filter((rule) => rule.targetRowId === rowId);
    const affectedBillIds = new Set(
      (snapshot.recurringBills ?? [])
        .filter((b) => b.categoryRowId === rowId)
        .map((b) => b.id)
    );

    if (selectedCell?.rowId === rowId) {
      setSelectedCell(null);
    }

    setState((prev) => ({
      ...prev,
      rows: prev.rows.filter((r) => r.id !== rowId),
      entries: prev.entries.filter((e) => e.rowId !== rowId),
      rules: prev.rules.filter((rule) => rule.targetRowId !== rowId),
      recurringBills: (prev.recurringBills ?? []).map((b) =>
        b.categoryRowId === rowId ? { ...b, categoryRowId: undefined } : b
      ),
    }));

    triggerUndoToast(`Categoria "${removedRow.name}" excluída`, () => {
      setState((prev) => ({
        ...prev,
        rows: prev.rows.some((r) => r.id === removedRow.id)
          ? prev.rows
          : [...prev.rows, removedRow],
        entries: [
          ...prev.entries,
          ...removedEntries.filter((re) => !prev.entries.some((e) => e.id === re.id)),
        ],
        rules: [
          ...prev.rules,
          ...removedRules.filter((rr) => !prev.rules.some((r) => r.id === rr.id)),
        ],
        recurringBills: (prev.recurringBills ?? []).map((b) =>
          affectedBillIds.has(b.id) ? { ...b, categoryRowId: removedRow.id } : b
        ),
      }));
    });
  };

  const handleMoveRow = (rowId: string, direction: 'up' | 'down') => {
    setState((prev) => {
      const target = prev.rows.find((r) => r.id === rowId);
      if (!target) return prev;
      const siblings = prev.rows
        .filter((r) => r.block === target.block && !r.hidden)
        .sort((a, b) => a.order - b.order);
      const idx = siblings.findIndex((r) => r.id === rowId);
      const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (idx < 0 || swapIdx < 0 || swapIdx >= siblings.length) return prev;

      const other = siblings[swapIdx];
      return {
        ...prev,
        rows: prev.rows.map((r) => {
          if (r.id === target.id) return { ...r, order: other.order };
          if (r.id === other.id) return { ...r, order: target.order };
          return r;
        }),
      };
    });
  };

  const handleToggleHideRow = (rowId: string) => {
    setState((prev) => ({
      ...prev,
      rows: prev.rows.map((r) => (r.id === rowId ? { ...r, hidden: !r.hidden } : r)),
    }));
  };

  // Contas Bancárias Manuais
  const handleAddAccount = (payload: {
    institution: string;
    institutionCode: string;
    type: AccountType;
    nickname: string;
    balance: number;
    color: string;
  }) => {
    setState((prev) => {
      if (prev.accounts.length >= MAX_BANK_ACCOUNTS) return prev;
      const usedSlots = new Set(prev.accounts.map((a) => a.slot));
      let freeSlot = 1;
      while (usedSlots.has(freeSlot) && freeSlot <= MAX_BANK_ACCOUNTS) freeSlot++;

      const nowIso = new Date().toISOString();
      const newAcc: BankAccount = {
        id: `acc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        slot: freeSlot,
        institution: payload.institution,
        institutionCode: payload.institutionCode,
        type: payload.type,
        nickname: payload.nickname,
        balance: payload.balance,
        color: payload.color,
        status: 'active',
        lastSync: nowIso,
        maskedAccount: `•••• ${String(1000 + freeSlot * 137).slice(-4)}`,
      };

      return {
        ...prev,
        accounts: [...prev.accounts, newAcc],
        auditLog: [
          {
            id: `aud-${Date.now()}`,
            timestamp: nowIso,
            action: 'Conta Adicionada ao Cofre',
            actor: `Titular (Slot ${freeSlot}/${MAX_BANK_ACCOUNTS})`,
            detail: `${newAcc.institution} (${newAcc.type}) cadastrada com controle privado local.`,
            securityProtocol: 'Cofre Privado CPF · LGPD',
            institution: newAcc.institution,
            status: 'success' as const,
            eventType: 'auth' as const,
          },
          ...prev.auditLog,
        ],
      };
    });
  };

  const handleUpdateAccountBalance = (accountId: string, balance: number) => {
    const nowIso = new Date().toISOString();
    setState((prev) => ({
      ...prev,
      accounts: prev.accounts.map((a) =>
        a.id === accountId ? { ...a, balance, lastSync: nowIso } : a
      ),
    }));
  };

  const handleTogglePauseAccount = (accountId: string) => {
    setState((prev) => {
      const acc = prev.accounts.find((a) => a.id === accountId);
      if (!acc) return prev;
      const nextStatus: AccountStatus = acc.status === 'active' ? 'paused' : 'active';
      const nowIso = new Date().toISOString();

      return {
        ...prev,
        accounts: prev.accounts.map((a) =>
          a.id === accountId ? { ...a, status: nextStatus } : a
        ),
        auditLog: [
          {
            id: `aud-${Date.now()}`,
            timestamp: nowIso,
            action: nextStatus === 'paused' ? 'Conta Pausada' : 'Conta Reativada',
            actor: `Slot ${acc.slot} · ${acc.institution}`,
            detail:
              nextStatus === 'paused'
                ? 'Conta excluída temporariamente do saldo consolidado.'
                : 'Conta incluída novamente no saldo consolidado.',
            securityProtocol: 'Cofre Privado CPF',
            institution: acc.institution,
            status: 'success' as const,
            eventType: 'status' as const,
          },
          ...prev.auditLog,
        ],
      };
    });
  };

  const handleDisconnectAccount = (accountId: string) => {
    setState((prev) => {
      const acc = prev.accounts.find((a) => a.id === accountId);
      if (!acc) return prev;
      const nowIso = new Date().toISOString();
      const remaining = prev.accounts
        .filter((a) => a.id !== accountId)
        .map((a, idx) => ({ ...a, slot: idx + 1 }));

      return {
        ...prev,
        accounts: remaining,
        auditLog: [
          {
            id: `aud-${Date.now()}`,
            timestamp: nowIso,
            action: 'Conta Removida do Cofre',
            actor: 'Titular',
            detail: `${acc.institution} removida da lista de contas.`,
            securityProtocol: 'Cofre Privado CPF',
            institution: acc.institution,
            status: 'revoked' as const,
            eventType: 'revoke' as const,
          },
          ...prev.auditLog,
        ],
      };
    });
  };

  // Cartões de Crédito & Compras Parceladas
  const handleAddCard = (card: Omit<CreditCardAccount, 'id' | 'createdAt'>) => {
    const nowIso = new Date().toISOString();
    const newCard: CreditCardAccount = {
      ...card,
      id: `card-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: nowIso,
    };
    setState((prev) => ({
      ...prev,
      creditCards: [...(prev.creditCards ?? []), newCard],
      auditLog: [
        {
          id: `aud-${Date.now()}`,
          timestamp: nowIso,
          action: 'Cartão Cadastrado',
          actor: 'Titular',
          detail: `${newCard.bankName} adicionado com fechamento dia ${newCard.closingDay} e vencimento dia ${newCard.dueDay}.`,
          securityProtocol: 'Cofre Privado CPF',
          institution: newCard.bankName,
          status: 'success' as const,
          eventType: 'auth' as const,
        },
        ...prev.auditLog,
      ],
    }));
  };

  const handleUpdateCard = (cardId: string, patch: Partial<CreditCardAccount>) => {
    setState((prev) => ({
      ...prev,
      creditCards: (prev.creditCards ?? []).map((c) =>
        c.id === cardId ? { ...c, ...patch } : c
      ),
    }));
  };

  const handleDeleteCard = (cardId: string) => {
    setState((prev) => {
      const nextPaid: Record<string, boolean> = {};
      Object.entries(prev.paidCardInvoices ?? {}).forEach(([k, v]) => {
        if (!k.startsWith(`${cardId}:`)) {
          nextPaid[k] = v;
        }
      });
      return {
        ...prev,
        creditCards: (prev.creditCards ?? []).filter((c) => c.id !== cardId),
        cardPurchases: (prev.cardPurchases ?? []).filter((p) => p.cardId !== cardId),
        paidCardInvoices: nextPaid,
      };
    });
  };

  const handleAddCardPurchase = (purchase: Omit<CreditCardPurchase, 'id' | 'createdAt'>) => {
    const newPurchase: CreditCardPurchase = {
      ...purchase,
      id: `cp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toISOString(),
    };
    setState((prev) => ({
      ...prev,
      cardPurchases: [...(prev.cardPurchases ?? []), newPurchase],
    }));
  };

  const handleUpdateCardPurchase = (purchaseId: string, patch: Partial<CreditCardPurchase>) => {
    setState((prev) => ({
      ...prev,
      cardPurchases: (prev.cardPurchases ?? []).map((p) =>
        p.id === purchaseId ? { ...p, ...patch } : p
      ),
    }));
  };

  const handleDeleteCardPurchase = (purchaseId: string) => {
    const snapshot = stateRef.current;
    const removed = (snapshot.cardPurchases ?? []).find((p) => p.id === purchaseId);
    const linkedEntries = snapshot.entries.filter((e) => e.linkedCardPurchaseId === purchaseId);
    setState((prev) => ({
      ...prev,
      cardPurchases: (prev.cardPurchases ?? []).filter((p) => p.id !== purchaseId),
      entries: prev.entries.filter((e) => e.linkedCardPurchaseId !== purchaseId),
    }));
    if (removed) {
      triggerUndoToast(`Compra "${removed.description}" removida`, () => {
        setState((prev) => ({
          ...prev,
          cardPurchases: (prev.cardPurchases ?? []).some((p) => p.id === removed.id)
            ? prev.cardPurchases
            : [...(prev.cardPurchases ?? []), removed],
          entries: [
            ...prev.entries,
            ...linkedEntries.filter((le) => !prev.entries.some((e) => e.id === le.id)),
          ],
        }));
      });
    }
  };

  const handleToggleCardInvoicePaid = (
    cardId: string,
    year: number,
    month: number,
    paymentAccountId?: string
  ) => {
    const key = getInvoiceMonthKey(cardId, year, month);
    const nowIso = new Date().toISOString();

    setState((prev) => {
      const current = Boolean(prev.paidCardInvoices?.[key]);
      const card = (prev.creditCards ?? []).find((c) => c.id === cardId);

      if (!current) {
        // Marcar fatura como paga: agora sim desconta do saldo em conta / livre
        const summary = card
          ? computeCreditCardSummary(
              card,
              prev.cardPurchases ?? [],
              prev.paidCardInvoices ?? {},
              year,
              month
            )
          : null;
        const invoiceAmount = Number((summary?.monthInvoiceAmount ?? 0).toFixed(2));
        const activeBankAccounts = prev.accounts.filter(
          (a) => a.status === 'active' && a.type !== 'Cartão de Crédito'
        );
        const resolvedAccountId =
          paymentAccountId === 'manual'
            ? 'manual'
            : paymentAccountId && activeBankAccounts.some((a) => a.id === paymentAccountId)
            ? paymentAccountId
            : activeBankAccounts[0]?.id ?? 'manual';

        const nextAccounts =
          invoiceAmount > 0 && resolvedAccountId !== 'manual'
            ? prev.accounts.map((acc) =>
                acc.id === resolvedAccountId
                  ? {
                      ...acc,
                      balance: Number((acc.balance - invoiceAmount).toFixed(2)),
                      lastSync: nowIso,
                    }
                  : acc
              )
            : prev.accounts;

        const invoiceRowId =
          prev.rows.find((r) => r.id.includes('cartao'))?.id ??
          prev.rows.find((r) => r.block === 'variable' && !r.hidden)?.id ??
          prev.rows.find((r) => r.block === 'fixed' && !r.hidden)?.id ??
          prev.rows[0]?.id ??
          'var-cartao-credito';

        const paymentEntry: TransactionEntry | null =
          invoiceAmount > 0 && card
            ? {
                id: `ent-inv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                rowId: invoiceRowId,
                year,
                month,
                day: Math.min(31, Math.max(1, card.dueDay || 15)),
                amount: invoiceAmount,
                description: `Pagamento Fatura ${
                  card.nickname ? `${card.bankName} · ${card.nickname}` : card.bankName
                }`,
                merchant: `Pagamento Fatura ${card.bankName}`,
                paymentMethod: 'transfer',
                entryNature: 'invoice_payment',
                creditCardId: cardId,
                linkedInvoiceKey: key,
                accountId: resolvedAccountId,
                source: 'manual',
                status: 'paid',
                createdAt: nowIso,
              }
            : null;

        return {
          ...prev,
          accounts: nextAccounts,
          entries: paymentEntry
            ? [...prev.entries.filter((e) => e.linkedInvoiceKey !== key), paymentEntry]
            : prev.entries,
          paidCardInvoices: {
            ...(prev.paidCardInvoices ?? {}),
            [key]: true,
          },
        };
      }

      // Reabrir fatura paga: estorna o pagamento da fatura para a conta original
      const existingPayments = prev.entries.filter((e) => e.linkedInvoiceKey === key);
      let nextAccounts = prev.accounts;
      if (existingPayments.length > 0) {
        nextAccounts = prev.accounts.map((acc) => {
          if (acc.status !== 'active' || acc.type === 'Cartão de Crédito') return acc;
          const refund = existingPayments
            .filter((p) => p.status === 'paid' && p.accountId === acc.id)
            .reduce((s, p) => s + p.amount, 0);
          if (refund <= 0) return acc;
          return {
            ...acc,
            balance: Number((acc.balance + refund).toFixed(2)),
            lastSync: nowIso,
          };
        });
      }

      return {
        ...prev,
        accounts: nextAccounts,
        entries: prev.entries.filter((e) => e.linkedInvoiceKey !== key),
        paidCardInvoices: {
          ...(prev.paidCardInvoices ?? {}),
          [key]: false,
        },
      };
    });
  };

  // Caixinhas (Reservas separadas estilo Nubank: Guardar / Resgatar)
  const handleCreateCaixinha = (payload: {
    name: string;
    targetAmount?: number;
    color?: string;
  }) => {
    const newBox: CaixinhaBox = {
      id: `cx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: payload.name.trim(),
      balance: 0,
      targetAmount:
        payload.targetAmount && payload.targetAmount > 0
          ? Number(payload.targetAmount.toFixed(2))
          : undefined,
      color: payload.color || '#820AD1',
      createdAt: new Date().toISOString(),
    };
    setState((prev) => ({
      ...prev,
      caixinhas: [...(prev.caixinhas ?? []), newBox],
    }));
  };

  const handleDeleteCaixinha = (caixinhaId: string) => {
    const snapshot = stateRef.current;
    const removedBox = (snapshot.caixinhas ?? []).find((c) => c.id === caixinhaId);
    if (!removedBox) return;
    const removedMovements = (snapshot.caixinhaMovements ?? []).filter(
      (m) => m.caixinhaId === caixinhaId
    );
    setState((prev) => {
      const nextMigratedIds = new Set(prev.migratedLegacySavingsRowIds ?? []);
      if (removedBox.migratedFromRowId) {
        nextMigratedIds.add(removedBox.migratedFromRowId);
      }
      return {
        ...prev,
        caixinhas: (prev.caixinhas ?? []).filter((c) => c.id !== caixinhaId),
        caixinhaMovements: (prev.caixinhaMovements ?? []).filter(
          (m) => m.caixinhaId !== caixinhaId
        ),
        migratedLegacySavingsRowIds: Array.from(nextMigratedIds),
      };
    });
    triggerUndoToast(`Caixinha "${removedBox.name}" excluída`, () => {
      setState((prev) => ({
        ...prev,
        caixinhas: (prev.caixinhas ?? []).some((c) => c.id === removedBox.id)
          ? prev.caixinhas
          : [...(prev.caixinhas ?? []), removedBox],
        caixinhaMovements: [
          ...(prev.caixinhaMovements ?? []),
          ...removedMovements.filter(
            (rm) => !(prev.caixinhaMovements ?? []).some((m) => m.id === rm.id)
          ),
        ],
      }));
    });
  };

  const handleMoveCaixinha = (payload: {
    caixinhaId: string;
    type: 'deposit' | 'withdraw';
    amount: number;
    accountId?: string;
    note?: string;
  }) => {
    const nowIso = new Date().toISOString();
    setState((prev) => {
      const box = (prev.caixinhas ?? []).find((c) => c.id === payload.caixinhaId);
      if (!box) return prev;
      const rawAmount = Number(payload.amount);
      if (!Number.isFinite(rawAmount) || rawAmount <= 0) return prev;
      const clampedAmount =
        payload.type === 'withdraw'
          ? Math.min(box.balance, Number(rawAmount.toFixed(2)))
          : Number(rawAmount.toFixed(2));
      if (clampedAmount <= 0) return prev;

      const deltaAccount = payload.type === 'deposit' ? -clampedAmount : clampedAmount;
      const targetAccId = payload.accountId || 'manual';

      const nextAccounts =
        targetAccId !== 'manual'
          ? prev.accounts.map((acc) =>
              acc.id === targetAccId &&
              acc.status === 'active' &&
              acc.type !== 'Cartão de Crédito'
                ? {
                    ...acc,
                    balance: Number((acc.balance + deltaAccount).toFixed(2)),
                    lastSync: nowIso,
                  }
                : acc
            )
          : prev.accounts;

      const nextCaixinhas = (prev.caixinhas ?? []).map((c) => {
        if (c.id !== box.id) return c;
        const nextBal =
          payload.type === 'deposit'
            ? c.balance + clampedAmount
            : Math.max(0, c.balance - clampedAmount);
        return { ...c, balance: Number(nextBal.toFixed(2)) };
      });

      const movement: CaixinhaMovement = {
        id: `cxm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        caixinhaId: box.id,
        type: payload.type,
        amount: clampedAmount,
        year: prev.settings.activeYear,
        month: Math.min(11, Math.max(0, Math.trunc(prev.settings.focusMonth ?? 0))),
        day: new Date().getDate(),
        accountId: targetAccId,
        note: payload.note,
        createdAt: nowIso,
      };

      return {
        ...prev,
        accounts: nextAccounts,
        caixinhas: nextCaixinhas,
        caixinhaMovements: [...(prev.caixinhaMovements ?? []), movement],
      };
    });
  };

  // Auto Rules
  const handleAddRule = (rule: Omit<AutoRule, 'id'>) => {
    setState((prev) => ({
      ...prev,
      rules: [...prev.rules, { ...rule, id: `rule-${Date.now()}` }],
    }));
  };

  const handleToggleRule = (ruleId: string) => {
    setState((prev) => ({
      ...prev,
      rules: prev.rules.map((r) => (r.id === ruleId ? { ...r, enabled: !r.enabled } : r)),
    }));
  };

  const handleDeleteRule = (ruleId: string) => {
    setState((prev) => ({
      ...prev,
      rules: prev.rules.filter((r) => r.id !== ruleId),
    }));
  };

  // Savings Goals
  const handleAddGoal = (goal: Omit<SavingsGoal, 'id' | 'createdAt'>) => {
    setState((prev) => ({
      ...prev,
      goals: [
        ...prev.goals,
        { ...goal, id: `goal-${Date.now()}`, createdAt: new Date().toISOString() },
      ],
    }));
  };

  const handleUpdateGoal = (goalId: string, patch: Partial<SavingsGoal>) => {
    setState((prev) => ({
      ...prev,
      goals: prev.goals.map((g) => (g.id === goalId ? { ...g, ...patch } : g)),
    }));
  };

  const handleDeleteGoal = (goalId: string) => {
    setState((prev) => ({
      ...prev,
      goals: prev.goals.filter((g) => g.id !== goalId),
    }));
  };

  // Recurring Bills
  const handleAddRecurringBill = (bill: Omit<RecurringBill, 'id' | 'createdAt'>) => {
    const newBill: RecurringBill = {
      ...bill,
      id: `rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toISOString(),
    };
    setState((prev) => ({
      ...prev,
      recurringBills: [...(prev.recurringBills ?? []), newBill],
    }));
  };

  const handleUpdateRecurringBill = (id: string, patch: Partial<RecurringBill>) => {
    setState((prev) => ({
      ...prev,
      recurringBills: (prev.recurringBills ?? []).map((b) =>
        b.id === id ? { ...b, ...patch } : b
      ),
    }));
  };

  const handleDeleteRecurringBill = (id: string) => {
    const removed = (stateRef.current.recurringBills ?? []).find((b) => b.id === id);
    setState((prev) => ({
      ...prev,
      recurringBills: (prev.recurringBills ?? []).filter((b) => b.id !== id),
    }));
    if (removed) {
      triggerUndoToast(`Recorrência "${removed.title}" removida`, () => {
        setState((prev) =>
          (prev.recurringBills ?? []).some((b) => b.id === removed.id)
            ? prev
            : { ...prev, recurringBills: [...(prev.recurringBills ?? []), removed] }
        );
      });
    }
  };

  // Chat Handlers
  const handleAppendMessages = (messages: ChatMessage[]) => {
    setState((prev) => ({
      ...prev,
      chatHistory: [...prev.chatHistory, ...messages],
    }));
  };

  const handleClearChat = () => {
    setState((prev) => ({ ...prev, chatHistory: [] }));
  };

  // Explicit Demo 2026 & Zero-Data Handlers
  const handleLoadDemo2026Data = () => {
    const demo = createDemo2026AppState();
    setSelectedCell(null);
    setState((prev) => ({
      ...demo,
      settings: {
        ...demo.settings,
        language: prev.settings.language,
        theme: prev.settings.theme,
        privacyMode: prev.settings.privacyMode,
      },
    }));
  };

  const handleClearOperationalData = () => {
    const clean = createCleanAppState();
    setSelectedCell(null);
    setState((prev) => ({
      ...clean,
      settings: {
        ...clean.settings,
        language: prev.settings.language,
        theme: prev.settings.theme,
        privacyMode: prev.settings.privacyMode,
      },
    }));
  };

  const handleImportBackup = (imported: AppState) => {
    setSelectedCell(null);
    setState(normalizeRestoredState(imported));
  };

  const handleConfirmSpreadsheetImport = (
    validRows: ValidatedImportRow[],
    options: { syncRecurrences: boolean }
  ) => {
    if (validRows.length === 0) return;
    const nowIso = new Date().toISOString();

    setState((prev) => {
      const nextRows = [...prev.rows];
      const createdRowIdMap = new Map<string, string>();
      const newEntries: TransactionEntry[] = [];
      const nextRecurring = [...(prev.recurringBills ?? [])];

      const normalizeKey = (block: string, name: string) =>
        `${block}::${name
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .trim()}`;

      for (const item of validRows) {
        let rowId = item.matchedRowId;

        if (!rowId) {
          const key = normalizeKey(item.block, item.categoryName);
          rowId = createdRowIdMap.get(key) ?? null;

          if (!rowId) {
            const existingMatch = nextRows.find(
              (r) => !r.hidden && normalizeKey(r.block, r.name) === key
            );
            if (existingMatch) {
              rowId = existingMatch.id;
            } else {
              const blockRows = nextRows.filter((r) => r.block === item.block);
              const maxOrder = blockRows.reduce((m, r) => Math.max(m, r.order), 0);
              rowId = `row-${item.block}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
              nextRows.push({
                id: rowId,
                block: item.block,
                name: item.categoryName.toUpperCase(),
                order: maxOrder + 1,
                isRecurring: item.isRecurring,
              });
            }
            createdRowIdMap.set(key, rowId);
          }
        }

        newEntries.push({
          id: `ent-imp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          rowId,
          year: item.year,
          month: item.month,
          day: item.day,
          amount: item.amount,
          description: item.description,
          merchant: item.description,
          paymentMethod: item.paymentMethod,
          entryNature: 'standard',
          installments: item.installments,
          installmentCurrent: item.installmentCurrent,
          installmentTotal: item.installmentTotal,
          accountId: item.accountId,
          source: 'manual',
          status: item.status,
          note: item.note,
          createdAt: nowIso,
        });

        if (options.syncRecurrences && item.isRecurring && item.block !== 'savings') {
          const recType = item.block === 'income' ? 'income' : 'debit';
          const titleKey = item.description.trim().toLowerCase();
          const alreadyExists = nextRecurring.some(
            (b) => b.title.trim().toLowerCase() === titleKey && b.dueDay === item.day && (b.type ?? 'debit') === recType
          );
          if (!alreadyExists) {
            const monthKey = `${item.year}-${String(item.month).padStart(2, '0')}`;
            nextRecurring.push({
              id: `rec-imp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              title: item.description,
              type: recType,
              amount: item.amount,
              dueDay: item.day,
              categoryRowId: rowId,
              active: true,
              statusByMonth: {
                [monthKey]: item.status === 'paid' ? 'paid' : 'pending',
              },
              notes: item.note,
              createdAt: nowIso,
            });
          }
        }
      }

      return {
        ...prev,
        rows: nextRows,
        entries: [...prev.entries, ...newEntries],
        recurringBills: nextRecurring,
        auditLog: [
          {
            id: `aud-${Date.now()}`,
            timestamp: nowIso,
            action: 'Importação de Planilha',
            actor: 'Titular',
            detail: `${newEntries.length} lançamento(s) importado(s) via CSV/Excel.`,
            securityProtocol: 'Cofre Privado CPF',
            status: 'success' as const,
            eventType: 'transaction' as const,
          },
          ...prev.auditLog,
        ],
      };
    });
  };

  const handleRunManualBackupNow = async () => {
    if (!authSession) return;
    const status = await createBackupSnapshotAndPersist(
      authSession.cpfId,
      state,
      authSession.profile,
      'manual',
      (sanitizedState, source) =>
        uploadServerBackupSnapshot(authSession.token, sanitizedState, source)
    );
    setAutoBackupStatus(status);
  };

  const selectedRow = selectedCell
    ? state.rows.find((r) => r.id === selectedCell.rowId) ?? null
    : null;
  const selectedCellEntries = selectedCell
    ? state.entries.filter(
        (e) =>
          e.rowId === selectedCell.rowId &&
          e.month === selectedCell.month &&
          e.year === state.settings.activeYear
      )
    : [];

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] dark:bg-[#090D16] text-slate-900 dark:text-slate-100">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          if (tab === 'settings') setSettingsSubTab('monitoring');
        }}
        alertCount={alerts.length}
        connectedAccountsCount={state.accounts.length}
        creditCardsCount={(state.creditCards ?? []).length}
        maxAccounts={MAX_BANK_ACCOUNTS}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onLockSession={() => setIsLocked(true)}
        onLogout={handleLogout}
        profile={authSession.profile}
        language={state.settings.language}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <TopBar
          activeTab={activeTab}
          activeYear={state.settings.activeYear}
          privacyMode={state.settings.privacyMode}
          theme={state.settings.theme}
          language={state.settings.language}
          onTogglePrivacy={() =>
            updateSettings({ privacyMode: !state.settings.privacyMode })
          }
          onToggleTheme={() =>
            updateSettings({ theme: state.settings.theme === 'dark' ? 'light' : 'dark' })
          }
          onOpenNewEntry={() => {
            setNewEntryFlowType(undefined);
            setNewEntryModalOpen(true);
          }}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        <main className="flex-1 min-w-0 overflow-x-hidden px-3.5 pt-4 sm:px-6 sm:pt-6 pb-safe-main max-w-[1600px] w-full mx-auto">
          <AnimatePresence initial={false}>
            <motion.div
              key={activeTab}
              initial={{ opacity: 0.4, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.1, ease: 'easeOut' }}
            >
              {activeTab === 'matrix' && (
                <MatrixGridView
                  rows={state.rows}
                  entries={state.entries}
                  accounts={state.accounts}
                  creditCards={state.creditCards ?? []}
                  cardPurchases={state.cardPurchases ?? []}
                  paidCardInvoices={state.paidCardInvoices ?? {}}
                  caixinhas={state.caixinhas ?? []}
                  caixinhaMovements={state.caixinhaMovements ?? []}
                  migratedLegacySavingsRowIds={state.migratedLegacySavingsRowIds ?? []}
                  goals={state.goals}
                  recurringBills={state.recurringBills ?? []}
                  totals={totals}
                  alerts={alerts}
                  settings={state.settings}
                  onSelectCell={(row, month) => setSelectedCell({ rowId: row.id, month })}
                  onUpdateSettings={updateSettings}
                  onUpdateRow={handleUpdateRow}
                  onAddRow={handleAddRow}
                  onDeleteRow={handleDeleteRow}
                  onMoveRow={handleMoveRow}
                  onToggleHideRow={handleToggleHideRow}
                  onAddRecurringBill={handleAddRecurringBill}
                  onUpdateRecurringBill={handleUpdateRecurringBill}
                  onDeleteRecurringBill={handleDeleteRecurringBill}
                  onCreateCaixinha={handleCreateCaixinha}
                  onDeleteCaixinha={handleDeleteCaixinha}
                  onMoveCaixinha={handleMoveCaixinha}
                  onOpenGoalSettings={() => {
                    setSettingsSubTab('goals');
                    setActiveTab('settings');
                  }}
                  onOpenAccountsHub={() => setActiveTab('accounts')}
                  onOpenCardsHub={() => setActiveTab('cards')}
                  onQuickEntry={(flowType) => {
                    setNewEntryVoiceAutoStart(false);
                    setNewEntryFlowType(flowType);
                    setNewEntryModalOpen(true);
                  }}
                  onQuickVoiceEntry={() => {
                    setNewEntryFlowType(undefined);
                    setNewEntryVoiceAutoStart(true);
                    setNewEntryModalOpen(true);
                  }}
                  onDuplicateEntryById={handleDuplicateEntryById}
                  onQuickCardPurchase={() => {
                    setActiveTab('cards');
                    setCardPurchaseTrigger((n) => n + 1);
                  }}
                />
              )}

              {activeTab === 'timeline' && (
                <TimelineView
                  rows={state.rows}
                  entries={state.entries}
                  accounts={state.accounts}
                  alerts={alerts}
                  settings={state.settings}
                  onUpdateSettings={updateSettings}
                />
              )}

              {activeTab === 'cards' && (
                <CreditCardsView
                  cards={state.creditCards ?? []}
                  purchases={state.cardPurchases ?? []}
                  paidCardInvoices={state.paidCardInvoices ?? {}}
                  accounts={state.accounts}
                  settings={state.settings}
                  openNewPurchaseTrigger={cardPurchaseTrigger}
                  onUpdateSettings={updateSettings}
                  onAddCard={handleAddCard}
                  onUpdateCard={handleUpdateCard}
                  onDeleteCard={handleDeleteCard}
                  onAddPurchase={handleAddCardPurchase}
                  onUpdatePurchase={handleUpdateCardPurchase}
                  onDeletePurchase={handleDeleteCardPurchase}
                  onToggleInvoicePaid={handleToggleCardInvoicePaid}
                />
              )}

              {activeTab === 'accounts' && (
                <AccountsSecurityView
                  accounts={state.accounts}
                  auditLog={state.auditLog}
                  settings={state.settings}
                  onAddAccount={handleAddAccount}
                  onUpdateAccountBalance={handleUpdateAccountBalance}
                  onTogglePauseAccount={handleTogglePauseAccount}
                  onDisconnectAccount={handleDisconnectAccount}
                />
              )}

              {activeTab === 'investments' && (
                <InvestmentSimulatorView totals={totals} settings={state.settings} />
              )}

              {activeTab === 'assistant' && (
                <AssistantChatView
                  state={state}
                  totals={totals}
                  alerts={alerts}
                  authToken={authSession.token}
                  onAppendMessages={handleAppendMessages}
                  onClearHistory={handleClearChat}
                />
              )}

              {activeTab === 'downloads' && (
                <DownloadCenterView
                  state={state}
                  totals={totals}
                  language={state.settings.language}
                  onConfirmImport={handleConfirmSpreadsheetImport}
                />
              )}

              {activeTab === 'settings' && (
                <SettingsView
                  state={state}
                  totals={totals}
                  alerts={alerts}
                  authToken={authSession.token}
                  profile={authSession.profile}
                  biometric={authSession.biometric}
                  initialSubTab={settingsSubTab}
                  onUpdateSettings={updateSettings}
                  onAddRule={handleAddRule}
                  onToggleRule={handleToggleRule}
                  onDeleteRule={handleDeleteRule}
                  onUpdateRow={handleUpdateRow}
                  onAddRow={handleAddRow}
                  onDeleteRow={handleDeleteRow}
                  onMoveRow={handleMoveRow}
                  onAddGoal={handleAddGoal}
                  onUpdateGoal={handleUpdateGoal}
                  onDeleteGoal={handleDeleteGoal}
                  onLoadDemo2026Data={handleLoadDemo2026Data}
                  onClearOperationalData={handleClearOperationalData}
                  onImportBackup={handleImportBackup}
                  onProfileUpdated={(updatedProfile) => {
                    saveCadastralDraft({
                      fullName: updatedProfile.fullName,
                      birthDate: updatedProfile.birthDate,
                      email: updatedProfile.email,
                      phone: updatedProfile.phone,
                      username: updatedProfile.username,
                      kycDocumentType: updatedProfile.kycDocumentType,
                      kycDocumentLast4: updatedProfile.kycDocumentLast4,
                    });
                    setAuthSession((prev) =>
                      prev ? { ...prev, profile: updatedProfile } : prev
                    );
                  }}
                  onBiometricUpdated={(updatedBio) =>
                    setAuthSession((prev) =>
                      prev ? { ...prev, biometric: updatedBio } : prev
                    )
                  }
                  onTestReinstallRecovery={handleTestReinstallRecovery}
                  autoBackupStatus={autoBackupStatus}
                  onRunManualBackupNow={handleRunManualBackupNow}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {/* Mobile Bottom Quick Nav (4 core actions for < 2 minute daily workflow) */}
      <nav
        aria-label="Navegação rápida mobile"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-[#0D1320]/95 backdrop-blur-md border-t border-slate-200 dark:border-white/[0.08] grid grid-cols-4 px-2 pt-1.5 pb-safe-nav"
      >
        <button
          type="button"
          onClick={() => setActiveTab('matrix')}
          className={`flex flex-col items-center justify-center gap-0.5 py-1 min-w-0 rounded-lg text-[10px] font-medium ${
            activeTab === 'matrix'
              ? 'text-blue-600 dark:text-blue-400 font-semibold'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <TableProperties className="h-4 w-4 shrink-0" />
          <span className="truncate max-w-full">Painel</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setNewEntryFlowType('expense');
            setNewEntryModalOpen(true);
          }}
          className="flex flex-col items-center justify-center gap-0.5 py-1 min-w-0 rounded-lg text-[10px] font-semibold text-emerald-600 dark:text-emerald-400"
        >
          <PlusCircle className="h-4 w-4 shrink-0" />
          <span className="truncate max-w-full">+ / − Rápido</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('cards')}
          className={`flex flex-col items-center justify-center gap-0.5 py-1 min-w-0 rounded-lg text-[10px] font-medium ${
            activeTab === 'cards'
              ? 'text-blue-600 dark:text-blue-400 font-semibold'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <CreditCard className="h-4 w-4 shrink-0" />
          <span className="truncate max-w-full">Cartões</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('settings')}
          className={`flex flex-col items-center justify-center gap-0.5 py-1 min-w-0 rounded-lg text-[10px] font-medium ${
            activeTab === 'settings'
              ? 'text-blue-600 dark:text-blue-400 font-semibold'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <SettingsIcon className="h-4 w-4 shrink-0" />
          <span className="truncate max-w-full">Ajustes</span>
        </button>
      </nav>

      <CellDetailDrawer
        isOpen={Boolean(selectedCell && selectedRow)}
        row={selectedRow}
        month={selectedCell?.month ?? null}
        year={state.settings.activeYear}
        entries={selectedCellEntries}
        accounts={state.accounts}
        categoryAverage={selectedRow ? totals.rowAverage[selectedRow.id] ?? 0 : 0}
        privacyMode={state.settings.privacyMode}
        language={state.settings.language}
        onClose={() => setSelectedCell(null)}
        onAddEntry={handleAddEntry}
        onUpdateEntry={handleUpdateEntry}
        onDeleteEntry={handleDeleteEntry}
        onReplaceCellTotal={handleReplaceCellTotal}
      />

      <NewEntryModal
        isOpen={newEntryModalOpen}
        rows={state.rows}
        accounts={state.accounts}
        creditCards={state.creditCards ?? []}
        activeYear={state.settings.activeYear}
        defaultMonth={state.settings.focusMonth ?? 10}
        initialFlowType={newEntryFlowType}
        autoStartVoice={newEntryVoiceAutoStart}
        language={state.settings.language}
        onClose={() => {
          setNewEntryModalOpen(false);
          setNewEntryVoiceAutoStart(false);
        }}
        onAddEntry={handleAddEntry}
        onAddRow={handleAddRow}
        onOpenCardsHub={() => {
          setNewEntryModalOpen(false);
          setActiveTab('cards');
        }}
      />

      <LockScreenModal
        isLocked={isLocked}
        authToken={authSession.token}
        profile={authSession.profile}
        biometric={authSession.biometric}
        language={state.settings.language}
        onUnlock={() => setIsLocked(false)}
        onLogout={handleLogout}
      />

      {undoToast && (
        <div
          role="status"
          className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] lg:bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-[#1A2234] text-white border border-white/15 shadow-2xl text-xs max-w-[92vw]"
        >
          <span className="truncate">{undoToast.label}</span>
          <button
            type="button"
            onClick={() => {
              undoToast.restore();
              setUndoToast(null);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#C9A86A] text-[#090D16] font-semibold hover:opacity-90 shrink-0"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Desfazer</span>
          </button>
          <button
            type="button"
            onClick={() => setUndoToast(null)}
            className="p-1 rounded text-slate-400 hover:text-white shrink-0"
            aria-label="Fechar"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <OfflineIndicator language={state.settings.language} />
    </div>
  );
}
