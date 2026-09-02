import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient, getSupabaseAdmin, listAllAuthUsers } from '@/lib/integrations/supabase';
import { isOwner } from '@/lib/auth/roles';

async function getAdminContext(request: NextRequest) {
  const supabase = createServerSupabaseClient(request);
  const {
    data: { user },
    error: userError
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return { error: NextResponse.json({ error: 'No autenticado' }, { status: 401 }) };
  }

  const adminSupabase = getSupabaseAdmin();
  const { data: profile } = await adminSupabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single();

  if (profile?.role !== 'admin' && profile?.role !== 'owner') {
    return { error: NextResponse.json({ error: 'No autorizado' }, { status: 403 }) };
  }

  return { adminSupabase, user, actorRole: profile.role };
}

async function countLinkedRows(
  adminSupabase: ReturnType<typeof getSupabaseAdmin>,
  table: string,
  column: string,
  userId: string
) {
  const { count, error } = await adminSupabase
    .from(table)
    .select('*', { count: 'exact', head: true })
    .eq(column, userId);

  if (error) {
    throw error;
  }

  return count ?? 0;
}

// IMP-040: columnas reales sobre las que se puede ordenar en SQL. Las
// columnas calculadas (totalCases, totalQuotes) requieren enriquecimiento
// post-query y solo se pueden ordenar dentro de la pagina actual — misma
// limitacion documentada en el fix de admin/clientes.
const SORTABLE_COLUMNS = new Set(['full_name', 'email', 'created_at', 'role']);

export async function GET(request: NextRequest) {
  try {
    const context = await getAdminContext(request);
    if (context.error) return context.error;
    const { adminSupabase } = context;

    const url = new URL(request.url);
    const page = Math.max(1, parseInt(url.searchParams.get('page') ?? '1', 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(url.searchParams.get('pageSize') ?? '25', 10) || 25));
    const q = (url.searchParams.get('q') ?? '').trim();
    const roleFilter = url.searchParams.get('role') ?? 'all';
    const statusFilter = url.searchParams.get('status') ?? 'all';
    const sortParam = url.searchParams.get('sort') ?? 'created_at';
    const sortAscending = url.searchParams.get('dir') === 'asc';
    const orderColumn = SORTABLE_COLUMNS.has(sortParam) ? sortParam : 'created_at';

    let baseQuery = adminSupabase
      .from('profiles')
      .select('id,full_name,phone,email,role,status,whatsapp_number,whatsapp_consent,created_at', { count: 'exact' });

    if (q) {
      const like = `%${q.replace(/[%,()"*]/g, '')}%`;
      baseQuery = baseQuery.or(`full_name.ilike.${like},email.ilike.${like},phone.ilike.${like}`);
    }
    if (roleFilter === 'admin' || roleFilter === 'client') baseQuery = baseQuery.eq('role', roleFilter);
    if (statusFilter === 'inactive') baseQuery = baseQuery.eq('status', 'inactive');
    if (statusFilter === 'active') baseQuery = baseQuery.neq('status', 'inactive');

    const { data: profiles, error, count } = await baseQuery
      .order(orderColumn, { ascending: sortAscending })
      .range((page - 1) * pageSize, page * pageSize - 1);

    if (error) {
      return NextResponse.json({ error: 'Error al obtener usuarios' }, { status: 500 });
    }

    // KPIs de todo el dataset (no solo la pagina actual)
    const [{ count: totalAdmins }, { count: totalClients }, { count: totalInactive }] = await Promise.all([
      adminSupabase.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'admin'),
      adminSupabase.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'client'),
      adminSupabase.from('profiles').select('id', { count: 'exact', head: true }).eq('status', 'inactive'),
    ]);

    const pageIds = (profiles ?? []).map((p) => p.id);

    // Enrich with auth email + quote/case counts + companies — ahora
    // escalado solo a las filas de esta pagina, no a todo el dataset.
    const [authUsers, quotesResult, casesResult, membershipsResult] = await Promise.all([
      listAllAuthUsers(),
      pageIds.length ? adminSupabase.from('quotes').select('client_id').in('client_id', pageIds) : Promise.resolve({ data: [] }),
      pageIds.length ? adminSupabase.from('cases').select('client_id,state').in('client_id', pageIds) : Promise.resolve({ data: [] }),
      pageIds.length ? adminSupabase.from('profile_companies').select('profile_id,role,company:companies(id,razon_social,cif_nif)').in('profile_id', pageIds) : Promise.resolve({ data: [] })
    ]);

    const emailMap = new Map(authUsers.map((u) => [u.id, u.email ?? '']));
    const quoteCounts = new Map<string, number>();
    for (const qt of quotesResult.data ?? []) {
      quoteCounts.set(qt.client_id, (quoteCounts.get(qt.client_id) ?? 0) + 1);
    }
    const caseCounts = new Map<string, number>();
    const activeCaseCounts = new Map<string, number>();
    for (const c of casesResult.data ?? []) {
      caseCounts.set(c.client_id, (caseCounts.get(c.client_id) ?? 0) + 1);
      if (c.state !== 'finalizado') {
        activeCaseCounts.set(c.client_id, (activeCaseCounts.get(c.client_id) ?? 0) + 1);
      }
    }
    const companiesMap = new Map<string, Array<{ id: string; razon_social: string; cif_nif: string | null; role: string }>>();
    for (const m of membershipsResult.data ?? []) {
      const co = (m.company as unknown) as { id: string; razon_social: string; cif_nif: string | null } | null;
      if (!co) continue;
      const list = companiesMap.get(m.profile_id) ?? [];
      list.push({ id: co.id, razon_social: co.razon_social, cif_nif: co.cif_nif, role: m.role });
      companiesMap.set(m.profile_id, list);
    }

    const users = (profiles ?? []).map((p) => ({
      ...p,
      email: emailMap.get(p.id) ?? p.email ?? '',
      totalQuotes: quoteCounts.get(p.id) ?? 0,
      totalCases: caseCounts.get(p.id) ?? 0,
      activeCases: activeCaseCounts.get(p.id) ?? 0,
      companies: companiesMap.get(p.id) ?? []
    }));

    return NextResponse.json({
      users,
      total: count ?? 0,
      page,
      pageSize,
      counts: { admins: totalAdmins ?? 0, clients: totalClients ?? 0, inactive: totalInactive ?? 0 },
    });
  } catch (error) {
    console.error('Admin users GET error:', error);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const context = await getAdminContext(request);
    if (context.error) return context.error;
    const { adminSupabase, user, actorRole } = context;

    const body = await request.json();
    const { userId, action } = body;

    if (!userId || typeof userId !== 'string') {
      return NextResponse.json({ error: 'userId requerido' }, { status: 400 });
    }

    // ── update_role ────────────────────────────────────────────────────────
    if (action === 'update_role' || (!action && body.role)) {
      const role = body.role;
      if (!['admin', 'client'].includes(role)) {
        return NextResponse.json({ error: 'Rol inválido' }, { status: 400 });
      }
      const { data: targetProfile } = await adminSupabase
        .from('profiles').select('role').eq('id', userId).maybeSingle();
      if (targetProfile?.role === 'owner' && !isOwner(actorRole)) {
        return NextResponse.json({ error: 'Solo el owner puede modificar esta cuenta' }, { status: 403 });
      }
      const { error } = await adminSupabase
        .from('profiles')
        .update({ role, updated_at: new Date().toISOString() })
        .eq('id', userId);
      if (error) return NextResponse.json({ error: 'Error al actualizar rol' }, { status: 500 });
      return NextResponse.json({ ok: true });
    }

    // ── update_profile ─────────────────────────────────────────────────────
    if (action === 'update_profile') {
      const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (body.full_name !== undefined) updates.full_name = body.full_name || null;
      if (body.phone !== undefined) updates.phone = body.phone || null;
      if (body.whatsapp_number !== undefined) updates.whatsapp_number = body.whatsapp_number || null;
      if (Object.keys(updates).length === 1) {
        return NextResponse.json({ error: 'Nada que actualizar' }, { status: 400 });
      }
      const { error } = await adminSupabase
        .from('profiles')
        .update(updates)
        .eq('id', userId);
      if (error) return NextResponse.json({ error: 'Error al actualizar perfil' }, { status: 500 });
      return NextResponse.json({ ok: true });
    }

    // ── toggle_status ──────────────────────────────────────────────────────
    if (action === 'toggle_status') {
      if (userId === user.id) {
        return NextResponse.json({ error: 'No puedes desactivar tu propia cuenta' }, { status: 400 });
      }
      const { data: profile } = await adminSupabase
        .from('profiles').select('status,role').eq('id', userId).single();
      if (profile?.role === 'owner' && !isOwner(actorRole)) {
        return NextResponse.json({ error: 'Solo el owner puede modificar esta cuenta' }, { status: 403 });
      }
      const newStatus = profile?.status === 'inactive' ? 'active' : 'inactive';
      const { error } = await adminSupabase
        .from('profiles')
        .update({ status: newStatus, updated_at: new Date().toISOString() })
        .eq('id', userId);
      if (error) return NextResponse.json({ error: 'Error al cambiar estado' }, { status: 500 });
      return NextResponse.json({ ok: true, status: newStatus });
    }

    return NextResponse.json({ error: 'Acción no reconocida' }, { status: 400 });
  } catch (error) {
    console.error('Admin users PATCH error:', error);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const context = await getAdminContext(request);
    if (context.error) return context.error;
    const { adminSupabase, user, actorRole } = context;

    const { userId } = await request.json();
    if (!userId || typeof userId !== 'string') {
      return NextResponse.json({ error: 'Usuario no válido' }, { status: 400 });
    }

    if (userId === user.id) {
      return NextResponse.json({ error: 'No puedes eliminar tu propio usuario admin.' }, { status: 400 });
    }

    const { data: targetProfile, error: profileError } = await adminSupabase
      .from('profiles')
      .select('id,role,full_name')
      .eq('id', userId)
      .maybeSingle();

    if (profileError) {
      return NextResponse.json({ error: 'No se pudo comprobar el usuario' }, { status: 500 });
    }

    if (!targetProfile) {
      return NextResponse.json({ error: 'Usuario no encontrado' }, { status: 404 });
    }

    if (targetProfile.role === 'admin') {
      return NextResponse.json(
        { error: 'No se puede eliminar un admin desde esta acción. Cambia primero su rol si procede.' },
        { status: 400 }
      );
    }

    if (targetProfile.role === 'owner' && !isOwner(actorRole)) {
      return NextResponse.json({ error: 'Solo el owner puede eliminar esta cuenta' }, { status: 403 });
    }

    const linkedChecks = await Promise.all([
      countLinkedRows(adminSupabase, 'quotes', 'client_id', userId),
      countLinkedRows(adminSupabase, 'cases', 'client_id', userId),
      countLinkedRows(adminSupabase, 'documents', 'client_id', userId),
      countLinkedRows(adminSupabase, 'review_requests', 'client_id', userId),
      countLinkedRows(adminSupabase, 'reviews', 'client_id', userId),
      countLinkedRows(adminSupabase, 'orders', 'client_id', userId),
      countLinkedRows(adminSupabase, 'subscriptions', 'client_id', userId),
      countLinkedRows(adminSupabase, 'messages', 'sender_id', userId),
      countLinkedRows(adminSupabase, 'profile_companies', 'profile_id', userId),
      countLinkedRows(adminSupabase, 'companies', 'created_by', userId)
    ]);

    const linkedTotal = linkedChecks.reduce((total, count) => total + count, 0);
    if (linkedTotal > 0) {
      return NextResponse.json(
        {
          error:
            'Este usuario tiene datos operativos asociados. Por seguridad no se elimina desde limpieza rápida.'
        },
        { status: 409 }
      );
    }

    const { error: deleteError } = await adminSupabase.auth.admin.deleteUser(userId);
    if (deleteError) {
      console.error('Admin users DELETE auth error:', deleteError);
      return NextResponse.json({ error: 'No se pudo eliminar el usuario en Auth' }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Admin users DELETE error:', error);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
