import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/integrations/supabase';
import { sendEmail } from '@/lib/email/send';
import { citaReminder, dailyAdminSummary, type DailySummaryData } from '@/lib/email/templates';
import { verifyCronRequest } from '@/lib/security/cron';

// Vercel Cron: runs daily at 08:30 UTC (30 min after fiscal-reminders)
// Protected by CRON_SECRET header
export const maxDuration = 60;

// Supports comma-separated list: "a@x.com,b@y.com"
// Also strips display-name format: "EXPERT <info@x.com>" → "info@x.com"
function parseAdminRecipients(): string[] {
  const raw = process.env.ADMIN_SUMMARY_EMAIL ?? process.env.RESEND_FROM_EMAIL ?? 'info@expertconsulting.es';
  return raw
    .split(',')
    .map((e) => e.trim().replace(/^[^<]*<([^>]+)>$/, '$1'))
    .filter(Boolean);
}

const ADMIN_RECIPIENTS = parseAdminRecipients();

// Cases blocking threshold: flag if awaiting docs or blocked for >3 days
const DAYS_PENDING_THRESHOLD = 3;
// Quotes: flag if open and no response for >5 days
const QUOTE_OPEN_DAYS = 5;

export async function GET(request: NextRequest) {
  const cronAuth = verifyCronRequest(request.headers, 'cron/daily-summary');
  if (!cronAuth.ok) {
    return NextResponse.json({ error: cronAuth.error }, { status: cronAuth.status });
  }

  console.log(JSON.stringify({ cron: 'daily-summary', event: 'start', at: new Date().toISOString() }));

  const admin  = getSupabaseAdmin();
  const now    = new Date();

  // Auto-expire quotes that have passed their expires_at (idempotent cleanup).
  // Admin previously had zero visibility into this — a priced quote a client
  // was still deciding on would just silently vanish. Now it's reported in
  // the daily summary below (quotesExpiredToday).
  let quotesExpiredToday = 0;
  const { data: expiredQuotes, error: expireError } = await admin
    .from('quotes')
    .update({ status: 'expired' })
    .in('status', ['sent', 'pending'])
    .not('expires_at', 'is', null)
    .lt('expires_at', now.toISOString())
    .select('id, title, amount_eur');

  if (expireError) {
    console.error('[daily-summary] quote expiry cleanup:', expireError);
  } else {
    quotesExpiredToday = expiredQuotes?.length ?? 0;
  }
  // ── Appointment reminders: send 24h-ahead email to each confirmed cita ──────
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowStr = tomorrow.toISOString().slice(0, 10); // YYYY-MM-DD

  const { data: tomorrowAppts } = await admin
    .from('appointments')
    .select('id,name,email,service,confirmed_date,confirmed_time,meeting_url')
    .eq('status', 'confirmed')
    .eq('confirmed_date', tomorrowStr);

  for (const appt of tomorrowAppts ?? []) {
    if (!appt.email || !appt.confirmed_date || !appt.confirmed_time) continue;
    const dateLabel = new Date((appt.confirmed_date as string) + 'T12:00:00').toLocaleDateString('es-ES', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    });
    sendEmail({
      to: appt.email as string,
      eventType: 'cita.reminder',
      ...citaReminder(
        appt.name as string,
        appt.service as string,
        dateLabel,
        appt.confirmed_time as string,
        appt.meeting_url as string | null,
      ),
      metadata: { appointment_id: appt.id },
    }).catch((e: unknown) => console.error('[daily-summary] cita reminder:', e));
  }

  const today  = now.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const since24h = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const thresholdDate = new Date(now.getTime() - DAYS_PENDING_THRESHOLD * 24 * 60 * 60 * 1000).toISOString();
  const quoteThresholdDate = new Date(now.getTime() - QUOTE_OPEN_DAYS * 24 * 60 * 60 * 1000).toISOString();

  // ── 1. Cases blocked ───────────────────────────────────────────────────────
  const { data: blockedCases } = await admin
    .from('cases')
    .select('id, service, client_id, updated_at')
    .eq('status', 'bloqueado')
    .order('updated_at', { ascending: true });

  // ── 2. Cases awaiting docs > DAYS_PENDING_THRESHOLD ───────────────────────
  const { data: awaitingDocsCases } = await admin
    .from('cases')
    .select('id, service, client_id, updated_at')
    .eq('status', 'pendiente_cliente')
    .lt('updated_at', thresholdDate)
    .order('updated_at', { ascending: true });

  // ── 3. Resolve client names ────────────────────────────────────────────────
  const allCases = [...(blockedCases ?? []), ...(awaitingDocsCases ?? [])];
  const clientIds = [...new Set(allCases.map((c) => c.client_id).filter(Boolean))];

  const nameMap = new Map<string, string>();
  if (clientIds.length > 0) {
    const { data: profiles } = await admin
      .from('profiles')
      .select('id, full_name')
      .in('id', clientIds);
    for (const p of profiles ?? []) {
      nameMap.set(p.id, p.full_name ?? p.id.slice(0, 8));
    }
  }

  const toCaseRow = (c: { id: string; service: string; client_id: string; updated_at: string }) => ({
    id: c.id,
    service: c.service ?? 'Trámite',
    client: nameMap.get(c.client_id) ?? '—',
    daysPending: Math.floor((now.getTime() - new Date(c.updated_at).getTime()) / 86400000),
  });

  // ── 4. Open quotes without response ───────────────────────────────────────
  const { data: openQuotes } = await admin
    .from('quotes')
    .select('id, title, client_id, amount_eur, created_at')
    .in('status', ['pending', 'sent'])
    .lt('created_at', quoteThresholdDate)
    .order('created_at', { ascending: true })
    .limit(10);

  const quoteClientIds = [...new Set((openQuotes ?? []).map((q) => q.client_id).filter(Boolean))];
  if (quoteClientIds.length > 0) {
    const { data: qProfiles } = await admin
      .from('profiles')
      .select('id, full_name')
      .in('id', quoteClientIds);
    for (const p of qProfiles ?? []) {
      nameMap.set(p.id, p.full_name ?? p.id.slice(0, 8));
    }
  }

  const quotesOpen: DailySummaryData['quotesOpen'] = (openQuotes ?? []).map((q) => ({
    id: q.id,
    title: q.title ?? 'Presupuesto',
    client: nameMap.get(q.client_id) ?? '—',
    amount: Number(q.amount_eur ?? 0),
    daysOpen: Math.floor((now.getTime() - new Date(q.created_at).getTime()) / 86400000),
  }));

  // ── 5. Failed subscription payments ───────────────────────────────────────
  const { data: failedSubs } = await admin
    .from('subscriptions')
    .select('client_id, plan_name')
    .in('status', ['past_due', 'unpaid']);

  const failedSubClientIds = [...new Set((failedSubs ?? []).map((s) => s.client_id).filter(Boolean))];
  if (failedSubClientIds.length > 0) {
    const { data: sProfiles } = await admin
      .from('profiles')
      .select('id, full_name')
      .in('id', failedSubClientIds);
    for (const p of sProfiles ?? []) {
      nameMap.set(p.id, p.full_name ?? p.id.slice(0, 8));
    }
  }

  const paymentsFailedSubs: DailySummaryData['paymentsFailedSubs'] = (failedSubs ?? []).map((s) => ({
    client: nameMap.get(s.client_id) ?? '—',
    plan: s.plan_name ?? 'Suscripción',
  }));

  // ── 6. New leads in last 24h ───────────────────────────────────────────────
  const { count: newLeads24h } = await admin
    .from('leads')
    .select('id', { count: 'exact', head: true })
    .gte('created_at', since24h);

  // ── 7. New WhatsApp messages in last 24h ──────────────────────────────────
  const { count: newMessages24h } = await admin
    .from('whatsapp_conversations')
    .select('id', { count: 'exact', head: true })
    .eq('direction', 'inbound')
    .gte('created_at', since24h);

  // Conversations Kia flagged as needing a human (stuck loop / no AI reply /
  // explicit escalation) — real-time push already fires when this happens,
  // this is just a safety net in case that was missed or push is disabled.
  const { count: waNeedsReview24h } = await admin
    .from('whatsapp_conversations')
    .select('id', { count: 'exact', head: true })
    .eq('direction', 'inbound')
    .eq('needs_review', true)
    .gte('created_at', since24h);

  // ── 7b. Registered clients who never converted (paid nothing yet) ─────────
  // The gap this closes: a client can register, even get an invite link
  // sent manually by admin, and just... never pay — with zero visibility
  // anywhere unless someone thinks to go look. Surfaces anyone who signed
  // up in the last 30 days with zero orders and zero subscriptions ever,
  // so admin gets a recurring nudge to follow up instead of relying on
  // noticing by accident.
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { data: recentClients } = await admin
    .from('profiles')
    .select('id, full_name, created_at')
    .eq('role', 'client')
    .gte('created_at', thirtyDaysAgo)
    .order('created_at', { ascending: true });

  let clientsNoPurchase: DailySummaryData['clientsNoPurchase'] = [];
  const recentClientIds = (recentClients ?? []).map((c) => c.id);
  if (recentClientIds.length > 0) {
    const [{ data: subClients }, { data: orderClients }] = await Promise.all([
      admin.from('subscriptions').select('client_id').in('client_id', recentClientIds),
      admin.from('orders').select('client_id').in('client_id', recentClientIds),
    ]);
    const purchasedIds = new Set([
      ...(subClients ?? []).map((s) => s.client_id),
      ...(orderClients ?? []).map((o) => o.client_id),
    ]);
    clientsNoPurchase = (recentClients ?? [])
      .filter((c) => !purchasedIds.has(c.id))
      .map((c) => ({
        id: c.id,
        client: c.full_name ?? c.id.slice(0, 8),
        daysAgo: Math.floor((now.getTime() - new Date(c.created_at).getTime()) / 86400000),
      }))
      .slice(0, 15);
  }

  // ── 8. Failed Holded sync jobs ─────────────────────────────────────────────
  const { count: holdedJobsFailed } = await admin
    .from('holded_sync_jobs')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'failed');

  // ── 9. Build and send summary ─────────────────────────────────────────────
  const summaryData: DailySummaryData = {
    date: today,
    casesBlocked     : (blockedCases ?? []).map(toCaseRow),
    casesAwaitingDocs: (awaitingDocsCases ?? []).map(toCaseRow),
    quotesOpen,
    quotesExpiredToday,
    clientsNoPurchase,
    paymentsFailedSubs,
    newLeads24h      : newLeads24h ?? 0,
    newMessages24h   : newMessages24h ?? 0,
    waNeedsReview24h : waNeedsReview24h ?? 0,
    holdedJobsFailed : holdedJobsFailed ?? 0,
  };

  const tpl = dailyAdminSummary(summaryData);

  let emailSent = true;
  let emailError: string | null = null;
  try {
    await sendEmail({
      to: ADMIN_RECIPIENTS,
      eventType: 'admin.daily_summary',
      ...tpl,
      metadata: {
        date: today,
        blockedCount: summaryData.casesBlocked.length,
        awaitingDocsCount: summaryData.casesAwaitingDocs.length,
      },
    });
    console.info('[cron/daily-summary] sent to', ADMIN_RECIPIENTS, summaryData);
  } catch (err) {
    emailSent = false;
    emailError = err instanceof Error ? err.message : String(err);
    console.error('[cron/daily-summary] sendEmail failed:', emailError);
  }

  return NextResponse.json({ ok: true, emailSent, emailError, ...summaryData });
}
