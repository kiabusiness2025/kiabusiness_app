import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createServerSupabaseClient, getSupabaseAdmin } from '@/lib/integrations/supabase';
import { sendEmail } from '@/lib/email/send';
import { holdedDemoRequested, holdedDemoRequestAdmin } from '@/lib/email/templates';

/**
 * POST /api/integrations/holded/request-trial
 *
 * Authenticated alternative to the public /api/holded-demo form: an EXPERT
 * client who doesn't have Holded yet asks EXPERT to open a free 14-day trial
 * for them. Reuses the existing holded_demos table + /admin/holded-demos
 * management flow (IMP: no client_id column there yet, so we tag it in
 * `notes` for admins to match to the account).
 */
const bodySchema = z.object({
  companyName: z.string().min(2).max(150).optional(),
  needs: z.string().max(800).optional(),
});

export async function POST(request: NextRequest) {
  try {
    const supabase = createServerSupabaseClient(request);
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user || !user.email) {
      return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 });
    }

    const admin = getSupabaseAdmin();
    const { data: profile } = await admin
      .from('profiles')
      .select('full_name, phone, company')
      .eq('id', user.id)
      .single();

    const name = profile?.full_name ?? user.email.split('@')[0];
    const companyName = parsed.data.companyName?.trim() || profile?.company?.trim() || name;

    // Avoid duplicate pending requests for the same client email
    const { data: existingPending } = await admin
      .from('holded_demos')
      .select('id')
      .eq('email', user.email)
      .eq('status', 'pending')
      .maybeSingle();

    if (existingPending) {
      return NextResponse.json({ ok: true, alreadyPending: true });
    }

    const { data: demo, error } = await admin
      .from('holded_demos')
      .insert({
        name,
        email: user.email,
        phone: profile?.phone ?? null,
        company_name: companyName,
        needs: parsed.data.needs ?? null,
        notes: `Solicitado desde el panel de cliente EXPERT (user_id: ${user.id})`,
        status: 'pending',
      })
      .select('id')
      .single();

    if (error || !demo?.id) {
      console.error('[holded/request-trial] insert error:', error?.message);
      return NextResponse.json({ error: 'No se pudo registrar la solicitud' }, { status: 500 });
    }

    const adminEmails = (process.env.ADMIN_EMAILS ?? 'info@expertconsulting.es')
      .split(',').map((e) => e.trim()).filter(Boolean);

    await Promise.all([
      sendEmail({
        to: user.email,
        eventType: 'holded_demo.requested',
        ...holdedDemoRequested(name, companyName),
        metadata: { demo_id: demo.id, client_id: user.id }
      }).catch((err) => console.error('[holded/request-trial] client email failed:', err)),
      sendEmail({
        to: adminEmails,
        eventType: 'holded_demo.request.admin',
        ...holdedDemoRequestAdmin({
          name,
          email: user.email,
          phone: profile?.phone,
          companyName,
          needs: parsed.data.needs,
          demoId: demo.id,
        }),
        metadata: { demo_id: demo.id, client_id: user.id }
      }).catch((err) => console.error('[holded/request-trial] admin email failed:', err)),
    ]);

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[holded/request-trial] unexpected error:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
