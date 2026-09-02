import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient, getSupabaseAdmin, listAllAuthUsers } from '@/lib/integrations/supabase';

async function requireAdmin(request: NextRequest) {
  const supabase = createServerSupabaseClient(request);
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return null;
  const admin = getSupabaseAdmin();
  const { data: profile } = await admin.from('profiles').select('role').eq('id', user.id).single();
  return (profile?.role === 'admin' || profile?.role === 'owner') ? admin : null;
}

// IMP-040: mismo agrupamiento que planKey() en app/(protected)/admin/clientes/page.tsx —
// se porta aqui para poder filtrar por categoria en servidor sin duplicar una
// lista de plan_name hardcodeada que pudiera desincronizarse.
function planCategory(planName: string | null): string {
  const label = planName ? planName.toLowerCase() : '';
  if (!label) return 'none';
  if (label.includes('supervisi')) return 'supervision';
  if (label.includes('avanzado')) return 'avanzado';
  if (label.includes('colaborativo')) return 'colaborativo';
  if (label.includes('personalizado') || label.includes('delegado') || label.includes('premium')) return 'personalizado';
  return planName ?? 'none';
}

const SORTABLE_COLUMNS = new Set(['full_name', 'created_at']);

// KPIs de TODO el dataset de clientes, independientes de filtros/pagina —
// se calculan siempre (incluido el caso 0-resultados) para que el KPI
// strip nunca muestre 0 cuando en realidad hay clientes con suscripcion/
// expediente activo, solo porque el filtro combinado actual no dio match.
async function computeClientKpis(admin: ReturnType<typeof getSupabaseAdmin>) {
  const [{ count: totalClients }, subsCountRes, casesCountRes] = await Promise.all([
    admin.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'client'),
    admin.from('subscriptions').select('client_id').eq('status', 'active'),
    admin.from('cases').select('client_id,state'),
  ]);
  const withSub = new Set((subsCountRes.data ?? []).map((s) => s.client_id as string)).size;
  const withCases = new Set(
    (casesCountRes.data ?? []).filter((c) => c.state !== 'finalizado').map((c) => c.client_id as string)
  ).size;
  return { total: totalClients ?? 0, withSub, withCases };
}

export async function GET(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) return NextResponse.json({ error: 'No autorizado' }, { status: 403 });

    const url = new URL(request.url);
    const page = Math.max(1, parseInt(url.searchParams.get('page') ?? '1', 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(url.searchParams.get('pageSize') ?? '25', 10) || 25));
    const q = (url.searchParams.get('q') ?? '').trim();
    const planFilter = url.searchParams.get('plan') ?? 'all';
    const activeFilter = url.searchParams.get('active') ?? 'all';
    const sortParam = url.searchParams.get('sort') ?? 'created_at';
    const sortAscending = url.searchParams.get('dir') === 'asc';
    const orderColumn = SORTABLE_COLUMNS.has(sortParam) ? sortParam : 'created_at';

    // ── Resolver restricciones de ID para los filtros de plan/actividad ──────
    // Estas tablas (subscripciones activas, expedientes) son naturalmente mas
    // pequenas que el total de clientes registrados, asi que traerlas enteras
    // para construir un whitelist/blacklist de IDs no reintroduce el problema
    // que esta paginacion resuelve (que era sobre `profiles` completo + 5 joins).
    // includeIds se intersecta entre filtros (debe cumplir TODOS); excludeIds
    // se une entre filtros (basta con cumplir UNO para quedar fuera).
    let includeIds: Set<string> | null = null;
    let excludeIds = new Set<string>();
    const intersect = (a: Set<string> | null, b: Set<string>) =>
      a === null ? new Set(b) : new Set([...a].filter((id) => b.has(id)));

    if (planFilter !== 'all') {
      const { data: subs } = await admin.from('subscriptions').select('client_id,plan_name').eq('status', 'active');
      if (planFilter === 'none') {
        const anySub = new Set((subs ?? []).map((s) => s.client_id as string));
        excludeIds = new Set([...excludeIds, ...anySub]);
      } else {
        const matching = new Set(
          (subs ?? [])
            .filter((s) => planCategory(s.plan_name as string) === planFilter)
            .map((s) => s.client_id as string)
        );
        includeIds = intersect(includeIds, matching);
      }
    }

    if (activeFilter !== 'all') {
      const { data: cases } = await admin.from('cases').select('client_id,state');
      const activeIds = new Set(
        (cases ?? []).filter((c) => c.state !== 'finalizado').map((c) => c.client_id as string)
      );
      if (activeFilter === 'active') {
        includeIds = intersect(includeIds, activeIds);
      } else {
        excludeIds = new Set([...excludeIds, ...activeIds]);
      }
    }

    // Fetch paginated client profiles
    let baseQuery = admin
      .from('profiles')
      .select('id,full_name,email,phone,whatsapp_number,role,status,created_at,stripe_customer_id', { count: 'exact' })
      .eq('role', 'client');

    if (q) {
      const like = `%${q.replace(/[%,()"*]/g, '')}%`;
      baseQuery = baseQuery.or(`full_name.ilike.${like},email.ilike.${like},phone.ilike.${like}`);
    }
    if (includeIds !== null) {
      const finalIds = [...includeIds].filter((id) => !excludeIds.has(id));
      // Sin resultados posibles — devolver vacio sin tocar la BD de mas
      if (finalIds.length === 0) {
        const kpis = await computeClientKpis(admin);
        return NextResponse.json({ clients: [], total: 0, page, pageSize, counts: kpis });
      }
      baseQuery = baseQuery.in('id', finalIds);
    } else if (excludeIds.size > 0) {
      baseQuery = baseQuery.not('id', 'in', `(${[...excludeIds].join(',')})`);
    }

    const { data: profiles, error: profErr, count } = await baseQuery
      .order(orderColumn, { ascending: sortAscending })
      .range((page - 1) * pageSize, page * pageSize - 1);

    if (profErr) return NextResponse.json({ error: profErr.message }, { status: 500 });

    const { total: totalClients, withSub, withCases } = await computeClientKpis(admin);

    const clientIds = (profiles ?? []).map((p) => p.id);
    const authUsers = await listAllAuthUsers();
    const emailById = new Map(authUsers.map((u) => [u.id, u.email ?? '']));

    // Parallel: cases count, subscriptions, last WA message, company links and integrations
    const [casesRes, subsRes, waRes, companyLinksRes, directIntegrationsRes] = await Promise.all([
      clientIds.length
        ? admin
            .from('cases')
            .select('client_id,state')
            .in('client_id', clientIds)
        : Promise.resolve({ data: [] }),
      clientIds.length
        ? admin
            .from('subscriptions')
            .select('client_id,plan_name,status')
            .in('client_id', clientIds)
            .eq('status', 'active')
        : Promise.resolve({ data: [] }),
      clientIds.length
        ? admin
            .from('whatsapp_conversations')
            .select('client_id,created_at,direction')
            .in('client_id', clientIds)
            .order('created_at', { ascending: false })
        : Promise.resolve({ data: [] }),
      clientIds.length
        ? admin
            .from('profile_companies')
            .select('profile_id, company_id')
            .in('profile_id', clientIds)
        : Promise.resolve({ data: [] }),
      clientIds.length
        ? admin
            .from('client_integrations')
            .select('client_id, company_id, provider, status')
            .eq('provider', 'holded')
            .eq('status', 'active')
            .in('client_id', clientIds)
        : Promise.resolve({ data: [] }),
    ]);

    const casesData   = casesRes.data ?? [];
    const subsData    = subsRes.data  ?? [];
    const waData      = waRes.data    ?? [];
    const companyLinks = companyLinksRes.data ?? [];
    const directIntegrations = directIntegrationsRes.data ?? [];
    const companyIds = [...new Set(companyLinks.map((row: { company_id: string }) => row.company_id).filter(Boolean))];
    const companyIntegrationsRes = companyIds.length
      ? await admin
          .from('client_integrations')
          .select('company_id, provider, status')
          .eq('provider', 'holded')
          .eq('status', 'active')
          .in('company_id', companyIds)
      : { data: [] };
    const companyIntegrations = companyIntegrationsRes.data ?? [];

    // Build lookup maps
    const casesByClient  = new Map<string, { total: number; active: number }>();
    for (const c of casesData) {
      const id = c.client_id as string;
      const prev = casesByClient.get(id) ?? { total: 0, active: 0 };
      casesByClient.set(id, {
        total: prev.total + 1,
        active: prev.active + (c.state !== 'finalizado' ? 1 : 0),
      });
    }

    const subByClient = new Map<string, string>(); // user_id → plan
    for (const s of subsData) subByClient.set(s.client_id as string, s.plan_name as string);

    const lastWaByClient = new Map<string, string>(); // user_id → created_at
    for (const w of waData) {
      const id = w.client_id as string;
      if (!lastWaByClient.has(id)) lastWaByClient.set(id, w.created_at as string);
    }
    const companyIdsByClient = new Map<string, string[]>();
    for (const row of companyLinks) {
      const profileId = row.profile_id as string;
      const companyId = row.company_id as string;
      companyIdsByClient.set(profileId, [...(companyIdsByClient.get(profileId) ?? []), companyId]);
    }
    const directHoldedClientIds = new Set(
      directIntegrations
        .map((row: { client_id: string | null }) => row.client_id)
        .filter(Boolean) as string[],
    );
    const holdedCompanyIds = new Set(
      companyIntegrations
        .map((row: { company_id: string | null }) => row.company_id)
        .filter(Boolean) as string[],
    );

    const clients = (profiles ?? []).map((p) => ({
      id:           p.id,
      full_name:    p.full_name,
      email:        emailById.get(p.id) ?? p.email ?? '',
      phone:        p.phone,
      whatsapp_number: p.whatsapp_number,
      status:       p.status ?? 'active',
      created_at:   p.created_at,
      totalCases:   casesByClient.get(p.id)?.total  ?? 0,
      activeCases:  casesByClient.get(p.id)?.active ?? 0,
      plan:         subByClient.get(p.id) ?? null,
      lastWhatsApp: lastWaByClient.get(p.id) ?? null,
      stripeCustomerId: p.stripe_customer_id ?? null,
      holdedConnected: directHoldedClientIds.has(p.id)
        || (companyIdsByClient.get(p.id) ?? []).some((companyId) => holdedCompanyIds.has(companyId)),
    }));

    return NextResponse.json({
      clients,
      total: count ?? 0,
      page,
      pageSize,
      counts: { total: totalClients ?? 0, withSub, withCases },
    });
  } catch (err) {
    console.error('[admin/clientes]', err);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
