import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient, getSupabaseAdmin } from '@/lib/integrations/supabase';
import { sendEmail } from '@/lib/email/send';
import { holdedDemoActivated, holdedOnboardingDone, holdedTrainingDone, holdedDemoConverted } from '@/lib/email/templates';
import { getPublicAppUrl } from '@/lib/utils/app-url';

const HOLDED_HELP_URL = `${getPublicAppUrl()}/holded/pack-starter`;
const CAL_FORMACION_LINK = process.env.NEXT_PUBLIC_CAL_FORMACION_LINK;
const CAL_FORMACION = CAL_FORMACION_LINK ? `https://cal.com/${CAL_FORMACION_LINK}` : `${getPublicAppUrl()}/cita`;

const VALID_STATUSES = ['pending', 'demo_active', 'onboarding_done', 'training_done', 'converted', 'closed'] as const;
type DemoStatus = typeof VALID_STATUSES[number];

async function requireAdmin(request: NextRequest) {
  const supabase = createServerSupabaseClient(request);
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return null;
  const admin = getSupabaseAdmin();
  const { data: profile } = await admin
    .from('profiles').select('role').eq('id', user.id).single();
  if (profile?.role !== 'admin' && profile?.role !== 'owner') return null;
  return admin;
}

export async function GET(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) return NextResponse.json({ error: 'No autorizado' }, { status: 403 });

    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status');
    const limit = Number(searchParams.get('limit') ?? '100');

    let query = admin
      .from('holded_demos')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (status) query = query.eq('status', status);

    const { data, error } = await query;
    if (error) throw error;

    return NextResponse.json({ demos: data ?? [] });
  } catch (err) {
    console.error('[admin/holded-demos] GET:', err);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) return NextResponse.json({ error: 'No autorizado' }, { status: 403 });

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'ID requerido' }, { status: 400 });

    const body = await request.json();
    const newStatus = body.status as DemoStatus;

    if (!VALID_STATUSES.includes(newStatus)) {
      return NextResponse.json({ error: 'Estado no válido' }, { status: 400 });
    }

    const { data: demo, error: fetchErr } = await admin
      .from('holded_demos')
      .select('name, email, status')
      .eq('id', id)
      .single();

    if (fetchErr || !demo) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });

    await admin
      .from('holded_demos')
      .update({
        status: newStatus,
        updated_at: new Date().toISOString(),
        ...(body.notes !== undefined ? { notes: body.notes } : {})
      })
      .eq('id', id);

    // Enviar email al cambiar a estados clave
    if (newStatus === 'demo_active' && demo.status === 'pending') {
      await sendEmail({
        to: demo.email,
        eventType: 'holded_demo.activated',
        ...holdedDemoActivated(demo.name, HOLDED_HELP_URL),
        metadata: { demo_id: id }
      });
    }

    if (newStatus === 'onboarding_done' && demo.status === 'demo_active') {
      await sendEmail({
        to: demo.email,
        eventType: 'holded_demo.onboarding_done',
        ...holdedOnboardingDone(demo.name, CAL_FORMACION),
        metadata: { demo_id: id }
      });
    }

    if (newStatus === 'training_done' && demo.status === 'onboarding_done') {
      await sendEmail({
        to: demo.email,
        eventType: 'holded_demo.training_done',
        ...holdedTrainingDone(demo.name),
        metadata: { demo_id: id }
      });
    }

    if (newStatus === 'converted' && demo.status !== 'converted') {
      await sendEmail({
        to: demo.email,
        eventType: 'holded_demo.converted',
        ...holdedDemoConverted(demo.name),
        metadata: { demo_id: id }
      });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[admin/holded-demos] PATCH:', err);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
