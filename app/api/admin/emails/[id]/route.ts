import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient, getSupabaseAdmin } from '@/lib/integrations/supabase';

async function requireAdmin(request: NextRequest) {
  const supabase = createServerSupabaseClient(request);
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return null;
  const admin = getSupabaseAdmin();
  const { data: profile } = await admin.from('profiles').select('role').eq('id', user.id).single();
  return (profile?.role === 'admin' || profile?.role === 'owner') ? admin : null;
}

// GET — fetch the full stored content of one sent email, for admin review.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin(request);
  if (!admin) return NextResponse.json({ error: 'No autorizado' }, { status: 403 });

  const { id } = await params;

  const { data: ev, error } = await admin
    .from('email_events')
    .select('id,event_type,recipient_email,subject,html,status,created_at')
    .eq('id', id)
    .single();

  if (error || !ev) return NextResponse.json({ error: 'Registro no encontrado' }, { status: 404 });

  return NextResponse.json({
    ...ev,
    html: ev.html ?? null,
    contentAvailable: Boolean(ev.html),
  });
}
