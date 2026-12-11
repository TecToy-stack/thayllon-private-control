import React, { useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  BellRing,
  CheckCircle2,
  CreditCard,
  PiggyBank,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import {
  AppLanguage,
  AppSettings,
  BankAccount,
  CaixinhaBox,
  CaixinhaMovement,
  CategoryRow,
  CreditCardAccount,
  CreditCardPurchase,
  MatrixTotals,
  RecurringBill,
  TransactionEntry,
} from '../types/finance';
import {
  computeMonthlyBudgetForecast,
  computeUpcomingCashflowAlerts,
  formatBRL,
} from '../utils/financeEngine';
import { getMonthNamesFull, getMonthNamesShort } from '../utils/i18n';

interface MonthlyBudgetHeroProps {
  rows: CategoryRow[];
  entries: TransactionEntry[];
  accounts: BankAccount[];
  recurringBills: RecurringBill[];
  creditCards: CreditCardAccount[];
  cardPurchases: CreditCardPurchase[];
  paidCardInvoices: Record<string, boolean>;
  caixinhas?: CaixinhaBox[];
  caixinhaMovements?: CaixinhaMovement[];
  migratedLegacySavingsRowIds?: string[];
  totals: MatrixTotals;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onFocusRecurrences?: () => void;
}

export const MonthlyBudgetHero: React.FC<MonthlyBudgetHeroProps> = ({
  rows,
  entries,
  accounts,
  recurringBills,
  creditCards,
  cardPurchases,
  paidCardInvoices,
  caixinhas = [],
  caixinhaMovements = [],
  migratedLegacySavingsRowIds = [],
  totals,
  settings,
  onUpdateSettings,
  onFocusRecurrences,
}) => {
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const { activeYear, focusMonth, privacyMode, language } = settings;
  const safeMonth = Math.min(11, Math.max(0, Math.trunc(focusMonth)));
  const leadDays = settings.alertLeadDays ?? 3;

  const monthNamesFull = getMonthNamesFull(language);
  const monthNamesShort = getMonthNamesShort(language);

  const filterableRows = useMemo(
    () =>
      rows
        .filter((r) => !r.hidden && (r.block === 'income' || r.block === 'fixed' || r.block === 'variable'))
        .sort((a, b) => a.block.localeCompare(b.block) || a.order - b.order),
    [rows]
  );

  const forecast = useMemo(
    () =>
      computeMonthlyBudgetForecast({
        rows,
        entries,
        accounts,
        recurringBills,
        creditCards,
        cardPurchases,
        paidCardInvoices,
        caixinhas,
        caixinhaMovements,
        migratedLegacySavingsRowIds,
        totals,
        year: activeYear,
        focusMonth: safeMonth,
        categoryRowId: categoryFilter,
      }),
    [
      rows,
      entries,
      accounts,
      recurringBills,
      creditCards,
      cardPurchases,
      paidCardInvoices,
      caixinhas,
      caixinhaMovements,
      migratedLegacySavingsRowIds,
      totals,
      activeYear,
      safeMonth,
      categoryFilter,
    ]
  );

  const cashflowAlerts = useMemo(
    () =>
      computeUpcomingCashflowAlerts({
        recurringBills,
        entries,
        creditCards,
        cardPurchases,
        paidCardInvoices,
        rows,
        year: activeYear,
        focusMonth: safeMonth,
        leadDays,
      }),
    [recurringBills, entries, creditCards, cardPurchases, paidCardInvoices, rows, activeYear, safeMonth, leadDays]
  );

  const labels = getHeroLabels(language);
  const hasActiveBankAccounts = accounts.some(
    (a) => a.status === 'active' && a.type !== 'Cartão de Crédito'
  );

  return (
    <div className="space-y-4">
      {/* SIMPLIFIED FORECAST HERO: LIVRE C/ SALDO ANTERIOR EM DESTAQUE + 3 BLOCOS DIRETOS */}
      <section className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-white/[0.08] overflow-hidden">
        <div className="px-4 sm:px-5 py-3 bg-slate-50/90 dark:bg-[#0D1320] border-b border-slate-200 dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <TrendingUp className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate">
              {labels.heroTitle} · {monthNamesFull[safeMonth]} {activeYear}
            </span>
          </div>

          <select
            aria-label="Filtrar previsão por categoria"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="w-full sm:w-auto sm:max-w-[230px] px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-[#111827] border border-slate-200 dark:border-white/[0.1] text-slate-800 dark:text-slate-200"
          >
            <option value="all">{labels.allCategories}</option>
            {filterableRows.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </div>

        <div className="p-4 sm:p-6 space-y-5">
          {/* DESTAQUE PRINCIPAL: LIVRE C/ SALDO ANTERIOR */}
          <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-br from-emerald-50/90 via-white to-slate-50 dark:from-emerald-950/30 dark:via-[#0F172A] dark:to-[#0D1320] border border-emerald-200/90 dark:border-emerald-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                <Wallet className="h-4 w-4 shrink-0" />
                <span>{labels.freeCashTitle}</span>
              </div>
              <div
                className={`text-3xl sm:text-5xl font-bold font-mono tabular-nums tracking-tight ${
                  forecast.availableCashWithCarryover >= 0
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {formatBRL(
                  forecast.availableCashWithCarryover,
                  privacyMode,
                  forecast.availableCashWithCarryover < 0
                )}
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-snug">
                {hasActiveBankAccounts ? labels.freeCashBankHint : labels.freeCashCarryHint}
              </p>
            </div>

            <div className="flex flex-col sm:items-end gap-1.5 shrink-0 text-xs font-mono tabular-nums">
              {!hasActiveBankAccounts && forecast.previousMonthCarryover !== 0 && (
                <div className="text-slate-600 dark:text-slate-300">
                  {labels.prevCarryLabel}:{' '}
                  <strong
                    className={
                      forecast.previousMonthCarryover >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-red-600 dark:text-red-400'
                    }
                  >
                    {formatBRL(forecast.previousMonthCarryover, privacyMode, true)}
                  </strong>
                </div>
              )}
              <div className="inline-flex items-center gap-1.5 text-blue-700 dark:text-blue-300 font-semibold">
                <PiggyBank className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {labels.caixinhaTotal}: {formatBRL(forecast.isolatedSavingsTotal, privacyMode)}
                </span>
              </div>
              {onFocusRecurrences && (
                <button
                  type="button"
                  onClick={onFocusRecurrences}
                  className="text-[11px] font-sans font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  {labels.manageRecurrences}
                </button>
              )}
            </div>
          </div>

          {/* 3 BLOCOS DIRETOS: ENTRADAS DO MÊS · GASTOS À VISTA · TOTAL DE FATURAS */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0D1320] border border-slate-200/90 dark:border-white/[0.08] space-y-1">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {labels.inflowsTitle} ({monthNamesShort[safeMonth]})
              </div>
              <div className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                {formatBRL(forecast.totalForecastIncome, privacyMode)}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {labels.receivedShort}: {formatBRL(forecast.realizedIncome, privacyMode)}
                {forecast.expectedPendingIncome > 0
                  ? ` · ${labels.pendingShort}: ${formatBRL(forecast.expectedPendingIncome, privacyMode)}`
                  : ''}
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0D1320] border border-slate-200/90 dark:border-white/[0.08] space-y-1">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {labels.spotExpensesTitle} ({monthNamesShort[safeMonth]})
              </div>
              <div className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {formatBRL(forecast.spotExpenseInMonth, privacyMode)}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {labels.spotExpensesHint}
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0D1320] border border-slate-200/90 dark:border-white/[0.08] space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {labels.invoicesTitle} ({monthNamesShort[safeMonth]})
                </span>
                <CreditCard className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              </div>
              <div className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-blue-600 dark:text-blue-400">
                {formatBRL(forecast.monthInvoicesTotal, privacyMode)}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {forecast.monthInvoicesTotal === 0
                  ? labels.noInvoices
                  : forecast.unpaidCardInvoices > 0
                  ? `${labels.openInvoices}: ${formatBRL(forecast.unpaidCardInvoices, privacyMode)}`
                  : labels.allInvoicesPaid}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* VENCIMENTOS & RECEBIMENTOS PRÓXIMOS */}
      <section className="rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-white/[0.08] px-4 py-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            {cashflowAlerts.length > 0 ? (
              <BellRing className="h-4 w-4 text-[#C9A86A] shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
            )}
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate">
              {cashflowAlerts.length > 0
                ? `${labels.alertsTitle} (${cashflowAlerts.length})`
                : `Sem vencimentos em ${leadDays}d (${monthNamesShort[safeMonth]}/${activeYear})`}
            </h3>
          </div>

          <div className="flex items-center gap-2 text-xs shrink-0">
            <label className="text-[11px] text-slate-500 dark:text-slate-400">
              {labels.leadDaysLabel}:
            </label>
            <select
              aria-label="Antecedência dos alertas"
              value={leadDays}
              onChange={(e) => onUpdateSettings({ alertLeadDays: Number(e.target.value) })}
              className="px-2 py-1 rounded-lg text-xs font-mono bg-slate-50 dark:bg-[#0D1320] border border-slate-200 dark:border-white/[0.1] text-slate-900 dark:text-slate-100"
            >
              <option value={1}>1d</option>
              <option value={3}>3d</option>
              <option value={5}>5d</option>
              <option value={7}>7d</option>
              <option value={10}>10d</option>
            </select>
          </div>
        </div>

        {cashflowAlerts.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
            {cashflowAlerts.slice(0, 6).map((al) => {
              const isIncome = al.kind === 'income';
              const toneClass =
                al.urgency === 'overdue'
                  ? 'border-red-200 dark:border-red-500/30 bg-red-50/70 dark:bg-red-950/20'
                  : al.urgency === 'today'
                  ? 'border-amber-300 dark:border-amber-500/35 bg-amber-50/70 dark:bg-amber-950/20'
                  : 'border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0D1320]';

              const whenText =
                al.urgency === 'overdue'
                  ? isIncome
                    ? 'Recebimento pendente'
                    : 'Atrasado'
                  : al.urgency === 'today'
                  ? 'Hoje'
                  : `Em ${al.daysDiff}d (Dia ${String(al.day).padStart(2, '0')})`;

              return (
                <div
                  key={al.id}
                  className={`px-3.5 py-2.5 rounded-lg border flex items-center justify-between gap-3 text-xs ${toneClass}`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {al.sourceType === 'card_invoice' ? (
                      <CreditCard className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
                    ) : isIncome ? (
                      <ArrowUpRight className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    ) : (
                      <ArrowDownRight className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                        {al.title}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {isIncome ? 'Recebimento' : 'Débito'} · {al.categoryLabel} ·{' '}
                        <span
                          className={
                            al.urgency === 'overdue'
                              ? 'text-red-600 dark:text-red-400 font-semibold'
                              : al.urgency === 'today'
                              ? 'text-amber-700 dark:text-amber-300 font-semibold'
                              : 'text-slate-700 dark:text-slate-300'
                          }
                        >
                          {whenText}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div
                    className={`font-mono font-semibold tabular-nums shrink-0 ${
                      isIncome
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {formatBRL(isIncome ? al.amount : -al.amount, privacyMode, isIncome)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};

function getHeroLabels(language: AppLanguage) {
  if (language === 'en') {
    return {
      heroTitle: 'Monthly Forecast',
      allCategories: 'All categories',
      freeCashTitle: 'Available Cash + Carryover',
      freeCashBankHint: 'Live balance across accounts · Credit purchases only deduct when invoice is paid',
      freeCashCarryHint: 'Real cash on hand today · Credit card purchases do not reduce this until invoice payment',
      prevCarryLabel: 'Prior carryover',
      caixinhaTotal: 'Saved in Vaults',
      manageRecurrences: 'Manage recurrences',
      inflowsTitle: 'Monthly Income',
      receivedShort: 'Received',
      pendingShort: 'Pending',
      spotExpensesTitle: 'Spot Expenses',
      spotExpensesHint: 'Pix · Debit · Cash · Transfer (excludes Credit)',
      invoicesTitle: 'Total Card Invoices',
      noInvoices: 'No invoices this month',
      openInvoices: 'Open',
      allInvoicesPaid: 'All paid',
      alertsTitle: 'Upcoming Debits & Receipts',
      leadDaysLabel: 'Alert',
    };
  }
  if (language === 'es') {
    return {
      heroTitle: 'Previsión del Mes',
      allCategories: 'Todas las categorías',
      freeCashTitle: 'Libre c/ Saldo Anterior',
      freeCashBankHint: 'Saldo real en cuentas · Compras a crédito solo descuentan al pagar factura',
      freeCashCarryHint: 'Dinero real disponible hoy · Compras con tarjeta no descuentan hasta pagar la factura',
      prevCarryLabel: 'Saldo anterior',
      caixinhaTotal: 'En Alcancías',
      manageRecurrences: 'Configurar recurrencias',
      inflowsTitle: 'Ingresos del Mes',
      receivedShort: 'Recibido',
      pendingShort: 'Pendiente',
      spotExpensesTitle: 'Gastos al Contado',
      spotExpensesHint: 'Pix · Débito · Efectivo · Transf. (sin Crédito)',
      invoicesTitle: 'Total de Facturas',
      noInvoices: 'Sin facturas este mes',
      openInvoices: 'Pendiente',
      allInvoicesPaid: 'Pagadas',
      alertsTitle: 'Próximos Vencimientos',
      leadDaysLabel: 'Alerta',
    };
  }
  return {
    heroTitle: 'Previsão do Mês',
    allCategories: 'Todas as categorias',
    freeCashTitle: 'Livre c/ Saldo Anterior',
    freeCashBankHint: 'Dinheiro real disponível hoje · Compras no Crédito não descontam até pagar a fatura',
    freeCashCarryHint: 'Dinheiro real disponível hoje · Gastos no Crédito só descontam no pagamento da fatura',
    prevCarryLabel: 'Saldo anterior',
    caixinhaTotal: 'Em Caixinhas',
    manageRecurrences: 'Configurar recorrências',
    inflowsTitle: 'Entradas do Mês',
    receivedShort: 'Recebido',
    pendingShort: 'A receber',
    spotExpensesTitle: 'Gastos à Vista',
    spotExpensesHint: 'Pix · Débito · Dinheiro · Transf. (sem Crédito)',
    invoicesTitle: 'Total de Faturas',
    noInvoices: 'Sem fatura no mês',
    openInvoices: 'Em aberto',
    allInvoicesPaid: 'Faturas pagas',
    alertsTitle: 'Vencimentos & Recebimentos Próximos',
    leadDaysLabel: 'Alerta',
  };
}
