import Link from 'next/link';
import {
  AlertCircle, ArrowRight, Building2, CheckCircle2,
  ChevronRight, Clock, FileText, FolderOpen, MessageCircle, Plus, Plug, Zap
} from 'lucide-react';
import { fetchWithCookies } from '@/lib/utils/server-fetch';
import { CASE_STATE_LABELS, CASE_STATE_COLORS, CASE_ACTION_GROUPS, normalizeCaseStateForProgress } from '@/lib/utils/case-states';

// Cubre nombres de estado legacy y actuales via normalizeCaseStateForProgress.
const NEXT_ACTION_BY_STATE: Record<string, string> = {
  nuevo: 'Expediente recién abierto',
  docs_pendientes: 'Sube los documentos solicitados para avanzar',
  docs_recibidos: 'Estamos revisando tu documentación',
  en_tramitacion: 'Tu trámite está en curso',
  pendiente_externo: 'Pendiente de organismo',
  resolucion_recibida: 'Resolución recibida, en preparación de entrega',
  entregado: 'Entregado',
  finalizado: 'Trámite completado'
};

interface CaseItem { id: string; service: string; state: string; opened_at: string; unread_count: number }
interface QuoteItem { id: string; status: string; amount_eur: number; service?: string }
interface SubItem { status: string }

function getPrimaryAction(
  cases: CaseItem[],
  quotes: QuoteItem[],
  hasCompany: boolean
): { title: string; desc: string; href: string; urgent: boolean } | null {
  const needsDocs = cases.find((c) => (CASE_ACTION_GROUPS.pendingDocs as readonly string[]).includes(c.state));
  if (needsDocs) return {
    title: 'Documentación pendiente',
    desc: `Tu expediente "${needsDocs.service}" necesita que subas documentos para continuar.`,
    href: `/dashboard/expedientes/${needsDocs.id}`,
    urgent: true
  };

  const pendingQuote = quotes.find((q) => q.status === 'sent' && q.amount_eur > 0);
  if (pendingQuote) return {
    title: 'Tienes un presupuesto pendiente de aprobación',
    desc: `Revisa la propuesta y apruébala para iniciar tu trámite.`,
    href: '/dashboard/presupuestos',
    urgent: true
  };

  if (!hasCompany) return {
    title: 'Completa el perfil de tu empresa',
    desc: 'Añade tus datos fiscales para gestionar expedientes, suscripciones y facturas.',
    href: '/dashboard/empresa/nueva',
    urgent: false
  };

  return null;
}

interface HoldedStatus { connected: boolean; status: string; last4: string | null; lastSync: string | null }
interface SubRecord    { status: string; post_purchase_onboarding_at: string | null; plan_name: string }
interface McpStatus    { connected: boolean }

export default async function DashboardPage() {
  const [quotesData, casesData, subsData, companiesData, profileData, holdedData] = await Promise.all([
    fetchWithCookies('/api/quotes'),
    fetchWithCookies('/api/cases'),
    fetchWithCookies('/api/subscriptions'),
    fetchWithCookies('/api/companies'),
    fetchWithCookies('/api/profile'),
    fetchWithCookies('/api/integrations/holded/status'),
  ]);

  const quotes: QuoteItem[] = quotesData?.quotes ?? [];
  const cases: CaseItem[] = casesData?.cases ?? [];
  const subscriptions: SubItem[] = subsData?.subscriptions ?? [];
  const allSubRecords: SubRecord[] = subsData?.subscriptions ?? [];
  const hasCompany = (companiesData?.companies?.length ?? 0) > 0;
  const profile    = profileData?.profile ?? null;
  const firstName  = profile?.full_name?.split(' ')[0] ?? null;
  const holded     = (holdedData as HoldedStatus | null);

  const activeCases = cases.filter((c) => c.state !== 'finalizado');
  const pendingQuotes = quotes.filter((q) => q.status === 'sent' && q.amount_eur > 0);
  const activeSubscriptions = subscriptions.filter((s) => s.status === 'active' || s.status === 'trialing');
  const totalUnread = cases.reduce((sum, c) => sum + (c.unread_count ?? 0), 0);

  // Only query MCP status when the user has an active subscription — avoids a DB round-trip
  // to holded_mcp_connections for the majority of users who will never see the Claude banner.
  const activePlan = allSubRecords.find((s) => s.status === 'active' || s.status === 'trialing');
  let showClaudeBanner = false;
  if (activePlan) {
    const mcpData   = await fetchWithCookies('/api/integrations/holded/mcp-status');
    const mcpStatus = (mcpData as McpStatus | null);
    showClaudeBanner = !mcpStatus?.connected;
  }

  const primaryAction = getPrimaryAction(cases, quotes, hasCompany);

  return (
    <main className="min-h-screen bg-[#f8f4eb]">
      {/* Page header */}
      <div className="border-b border-[#d8cbb5] bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-7">
          <div>
            <h1 className="font-serif text-2xl font-bold text-[#07111d] md:text-3xl">
              {firstName ? `Hola, ${firstName}` : 'Mi panel'}
            </h1>
            <p className="mt-1 text-sm text-[#29384a]">Tu área privada de EXPERT</p>
          </div>
          <Link
            href="/solicitar-presupuesto"
            className="inline-flex items-center gap-2 rounded-lg bg-[#d7a33a] px-4 py-2.5 text-sm font-bold text-[#061321] transition hover:bg-[#f0bf54]"
          >
            <Plus className="h-4 w-4" />
            <span className="hidden sm:inline">Nuevo presupuesto</span>
            <span className="sm:hidden">Nuevo</span>
          </Link>
        </div>
      </div>

      <div className="mx-auto max-w-5xl space-y-6 px-6 py-8">

        {/* ── ONBOARDING BANNER ── */}
        {profile && !profile.onboarding_completed_at && (
          <Link
            href="/dashboard/onboarding"
            className="flex items-center justify-between gap-4 rounded-2xl border border-[#d7a33a]/50 bg-[#d7a33a]/8 px-5 py-4 transition hover:border-[#d7a33a] hover:bg-[#d7a33a]/12"
          >
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#d7a33a]/20">
                <Zap className="h-4 w-4 text-[#d7a33a]" />
              </div>
              <div>
                <p className="text-sm font-semibold text-[#07111d]">Completa la configuración inicial</p>
                <p className="text-xs text-[#29384a]/70">Solo 2 minutos — añade tus datos y conecta tu empresa</p>
              </div>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-[#d7a33a]" />
          </Link>
        )}

        {/* ── CLAUDE BANNER (active subscribers without MCP) ── */}
        {showClaudeBanner && (
          <Link
            href="/dashboard/post-compra"
            className="flex items-center justify-between gap-4 rounded-2xl border border-purple-200 bg-purple-50 px-5 py-4 transition hover:border-purple-300 hover:bg-purple-50/80"
          >
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-purple-100">
                <Plug className="h-4 w-4 text-purple-600" />
              </div>
              <div>
                <p className="text-sm font-semibold text-purple-900">Conecta Holded a Claude</p>
                <p className="text-xs text-purple-700/70">
                  Automatiza facturas y análisis contable con IA — incluido en tu {activePlan?.plan_name ?? 'plan'}
                </p>
              </div>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-purple-500" />
          </Link>
        )}

        {/* ── PRÓXIMA ACCIÓN (dynamic) ── */}
        {primaryAction ? (
          <Link
            href={primaryAction.href}
            className={`flex items-start justify-between gap-4 rounded-2xl border p-5 transition hover:shadow-md sm:items-center ${
              primaryAction.urgent
                ? 'border-amber-200 bg-amber-50 hover:border-amber-300'
                : 'border-[#d7a33a]/40 bg-[#d7a33a]/5 hover:border-[#d7a33a]/60'
            }`}
          >
            <div className="flex items-start gap-4 sm:items-center">
              <div className={`mt-0.5 shrink-0 sm:mt-0 ${primaryAction.urgent ? 'text-amber-500' : 'text-[#d7a33a]'}`}>
                <AlertCircle className="h-6 w-6" />
              </div>
              <div>
                <p className={`font-semibold ${primaryAction.urgent ? 'text-amber-800' : 'text-[#07111d]'}`}>
                  {primaryAction.title}
                </p>
                <p className="mt-0.5 text-sm text-[#29384a]">{primaryAction.desc}</p>
              </div>
            </div>
            <ArrowRight className={`h-5 w-5 shrink-0 ${primaryAction.urgent ? 'text-amber-500' : 'text-[#d7a33a]'}`} />
          </Link>
        ) : (
          activeCases.length > 0 && (
            <div className="flex items-center gap-3 rounded-2xl border border-green-200 bg-green-50 px-5 py-4">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-green-600" />
              <p className="text-sm font-semibold text-green-800">Todo al día — no tienes acciones pendientes</p>
            </div>
          )
        )}

        {/* ── UNREAD MESSAGES BANNER ── */}
        {totalUnread > 0 && (
          <Link
            href="/dashboard/expedientes"
            className="flex items-center justify-between gap-4 rounded-2xl border border-blue-200 bg-blue-50 px-5 py-4 transition hover:border-blue-300 hover:shadow-sm"
          >
            <div className="flex items-center gap-3">
              <MessageCircle className="h-5 w-5 shrink-0 text-blue-600" />
              <p className="text-sm font-semibold text-blue-800">
                Tienes {totalUnread} mensaje{totalUnread !== 1 ? 's' : ''} sin leer de tu asesor
              </p>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-blue-500" />
          </Link>
        )}

        {/* ── KPIs ── */}
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <Link
            href="/dashboard/expedientes"
            className="group rounded-2xl border border-[#d8cbb5] bg-white p-5 shadow-sm transition hover:border-[#d7a33a] hover:shadow-md"
          >
            <div className="flex items-center justify-between">
              <FolderOpen className="h-5 w-5 text-[#c88b25]" />
              <p className="font-serif text-3xl font-bold text-[#07111d]">{activeCases.length}</p>
            </div>
            <p className="mt-3 text-xs font-semibold text-[#29384a]">Expedientes activos</p>
            <p className="mt-1 text-xs font-semibold text-[#d7a33a] transition group-hover:translate-x-1">
              Ver expedientes →
            </p>
          </Link>

          <Link
            href="/dashboard/presupuestos"
            className="group rounded-2xl border border-[#d8cbb5] bg-white p-5 shadow-sm transition hover:border-[#d7a33a] hover:shadow-md"
          >
            <div className="flex items-center justify-between">
              <FileText className="h-5 w-5 text-[#c88b25]" />
              <p className="font-serif text-3xl font-bold text-[#07111d]">{pendingQuotes.length}</p>
            </div>
            <p className="mt-3 text-xs font-semibold text-[#29384a]">Presupuestos pendientes</p>
            <p className="mt-1 text-xs font-semibold text-[#d7a33a] transition group-hover:translate-x-1">
              Ver presupuestos →
            </p>
          </Link>

          <Link
            href="/dashboard/suscripciones"
            className="group rounded-2xl border border-[#d8cbb5] bg-white p-5 shadow-sm transition hover:border-[#d7a33a] hover:shadow-md col-span-2 sm:col-span-1"
          >
            <div className="flex items-center justify-between">
              <Zap className="h-5 w-5 text-[#c88b25]" />
              <p className="font-serif text-3xl font-bold text-[#07111d]">{activeSubscriptions.length}</p>
            </div>
            <p className="mt-3 text-xs font-semibold text-[#29384a]">Suscripciones activas</p>
            <p className="mt-1 text-xs font-semibold text-[#d7a33a] transition group-hover:translate-x-1">
              Ver planes →
            </p>
          </Link>
        </div>

        {/* ── HOLDED INTEGRATION STATUS ── */}
        <Link
          href="/dashboard/integraciones/holded"
          className={`flex items-center justify-between gap-4 rounded-2xl border p-4 transition hover:shadow-sm ${
            holded?.connected
              ? 'border-emerald-200 bg-emerald-50 hover:border-emerald-300'
              : 'border-[#e8dfc8] bg-white hover:border-[#c88b25]/40'
          }`}
        >
          <div className="flex items-center gap-3">
            <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${holded?.connected ? 'bg-emerald-100' : 'bg-[#c88b25]/10'}`}>
              <Plug className={`h-4 w-4 ${holded?.connected ? 'text-emerald-600' : 'text-[#c88b25]'}`} />
            </div>
            <div>
              <p className={`text-sm font-semibold ${holded?.connected ? 'text-emerald-800' : 'text-[#3d3528]'}`}>
                {holded?.connected ? 'Holded conectado' : 'Conecta Holded para ver tu contabilidad en tiempo real'}
              </p>
              {holded?.connected && holded.lastSync && (
                <p className="text-xs text-[#7a6e5f]">
                  Última sincronización: {new Date(holded.lastSync).toLocaleDateString('es-ES')}
                  {holded.last4 && ` · API key ••••${holded.last4}`}
                </p>
              )}
              {!holded?.connected && (
                <p className="text-xs text-[#a89880]">IVA estimado, facturas, saldos y alertas fiscales</p>
              )}
            </div>
          </div>
          <ArrowRight className={`h-4 w-4 shrink-0 ${holded?.connected ? 'text-emerald-500' : 'text-[#c88b25]'}`} />
        </Link>

        {/* ── EXPEDIENTES ACTIVOS ── */}
        {activeCases.length > 0 && (
          <div className="rounded-2xl border border-[#d8cbb5] bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-[#d8cbb5] px-6 py-4">
              <h2 className="font-serif text-base font-bold text-[#07111d]">Expedientes en curso</h2>
              <Link
                href="/dashboard/expedientes"
                className="text-xs font-semibold text-[#c88b25] transition hover:text-[#d7a33a]"
              >
                Ver todos →
              </Link>
            </div>
            <ul className="divide-y divide-[#f0e8d8]">
              {activeCases.slice(0, 4).map((c) => {
                const canonicalState = normalizeCaseStateForProgress(c.state);
                const nextAction = NEXT_ACTION_BY_STATE[canonicalState] ?? NEXT_ACTION_BY_STATE.en_tramitacion;
                return (
                  <li key={c.id}>
                    <Link
                      href={`/dashboard/expedientes/${c.id}`}
                      className="flex items-center justify-between gap-4 px-6 py-4 transition hover:bg-[#faf7f0]"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[#07111d]">{c.service}</p>
                        <p className="mt-0.5 text-xs text-[#29384a]">
                          {nextAction}
                          {c.unread_count > 0 && (
                            <span className="ml-2 inline-flex items-center gap-0.5 font-semibold text-blue-600">
                              <MessageCircle className="h-3 w-3" />
                              {c.unread_count} nuevo{c.unread_count !== 1 ? 's' : ''}
                            </span>
                          )}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-3">
                        <span className={`hidden rounded-full px-2.5 py-0.5 text-xs font-semibold sm:inline-flex ${CASE_STATE_COLORS[c.state] ?? 'bg-gray-100 text-gray-600'}`}>
                          {CASE_STATE_LABELS[c.state] ?? c.state}
                        </span>
                        <ChevronRight className="h-4 w-4 text-[#c88b25]" />
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* ── ESTADO VACÍO (sin nada todavía) ── */}
        {activeCases.length === 0 && pendingQuotes.length === 0 && (
          <div className="rounded-2xl border border-dashed border-[#d8cbb5] bg-white p-8 text-center">
            <Clock className="mx-auto h-10 w-10 text-[#d8cbb5]" />
            <h2 className="mt-4 font-serif text-lg font-bold text-[#07111d]">Aún no tienes trámites</h2>
            <p className="mt-2 text-sm text-[#29384a]">
              Solicita un presupuesto y en menos de 24 horas hábiles recibirás una propuesta personalizada.
            </p>
            <Link
              href="/solicitar-presupuesto"
              className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#d7a33a] px-6 py-3 text-sm font-bold text-[#061321] transition hover:bg-[#f0bf54]"
            >
              Solicitar presupuesto <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        )}

        {/* ── SETUP EMPRESA ── */}
        {!hasCompany && (
          <div className="flex flex-col gap-4 rounded-2xl border border-[#d7a33a]/30 bg-[#d7a33a]/5 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-4">
              <div className="rounded-xl bg-[#d7a33a]/15 p-2.5 text-[#d7a33a]">
                <Building2 className="h-5 w-5" />
              </div>
              <div>
                <p className="font-semibold text-[#07111d]">Datos de empresa pendientes</p>
                <p className="mt-0.5 text-sm text-[#29384a]">
                  Necesarios para gestionar expedientes, suscripciones y facturación.
                </p>
              </div>
            </div>
            <Link
              href="/dashboard/empresa/nueva"
              className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-[#d7a33a] px-4 py-2 text-sm font-semibold text-[#061321] transition hover:bg-[#f0bf54]"
            >
              <Plus className="h-4 w-4" />
              Añadir empresa
            </Link>
          </div>
        )}

        {/* ── PLAN CTA (si no tiene suscripción activa) ── */}
        {activeSubscriptions.length === 0 && activeCases.length > 0 && (
          <div className="rounded-2xl border border-[#d7a33a]/20 bg-white p-6">
            <div className="flex items-start gap-4">
              <Zap className="mt-0.5 h-5 w-5 shrink-0 text-[#d7a33a]" />
              <div>
                <p className="font-semibold text-[#07111d]">¿Necesitas gestión mensual continua?</p>
                <p className="mt-1 text-sm text-[#29384a]">
                  Con nuestros planes gestionamos todos tus trámites fiscales y administrativos cada mes.
                </p>
                <Link
                  href="/planes"
                  className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-[#c88b25] underline underline-offset-4 transition hover:text-[#d7a33a]"
                >
                  Ver planes desde 99 €/mes <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>
          </div>
        )}

      </div>
    </main>
  );
}
