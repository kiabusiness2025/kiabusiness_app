import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createServerSupabaseClient, getFirstAdminProfileId, getSupabaseAdmin, listAllAuthUsers } from '@/lib/integrations/supabase';
import { sendEmail } from '@/lib/email/send';
import { quoteReceivedClient, quoteReceivedAdmin } from '@/lib/email/templates';
import { verifyRecaptchaToken } from '@/lib/utils/recaptcha';
import { checkSpam, checkRateLimit, getClientIp } from '@/lib/utils/spam-guard';
import { notifyAdmins } from '@/lib/integrations/push';

const quoteRequestSchema = z.object({
  hp_url: z.string().optional(),
  email: z.string().email(),
  name: z.string().min(2).max(100),
  phone: z.string().max(20).optional(),
  services: z.array(z.string().min(1)).min(1),
  description: z.string().max(1000).optional(),
  recaptcha_token: z.string().optional()
});

export async function POST(request: NextRequest) {
  try {
    const requestBody = await request.json();

    if (String(requestBody.hp_url ?? '').trim()) {
      return NextResponse.json({ success: true });
    }

    const ip = getClientIp(request.headers);
    if (!checkRateLimit(ip)) {
      return NextResponse.json({ error: 'Demasiadas solicitudes. Inténtalo más tarde.' }, { status: 429 });
    }

    const validated = quoteRequestSchema.parse(requestBody);

    const spam = checkSpam({
      name: validated.name,
      email: validated.email,
      message: validated.description
    });
    if (spam.isSpam) {
      return NextResponse.json({ success: true });
    }

    const recaptcha = await verifyRecaptchaToken({
      token: String(validated.recaptcha_token ?? ''),
      action: 'quote_request'
    });
    if (!recaptcha.ok) {
      return NextResponse.json({ error: 'Verificación anti-spam fallida. Inténtalo de nuevo.' }, { status: 400 });
    }

    const adminId = await getFirstAdminProfileId();
    if (!adminId) {
      return NextResponse.json(
        { error: 'No se encontró un perfil de administrador para asignar la solicitud' },
        { status: 500 }
      );
    }

    // Best-effort: link the quote to a real account so it's payable from
    // /dashboard/presupuestos once priced. Checks the current session first
    // (visitor already logged in), then falls back to matching by email
    // (registered client filling the public form logged out). If neither
    // matches, client_id stays null — the quote-responded email now always
    // includes a direct Stripe link so it's still payable either way.
    let resolvedClientId: string | null = null;
    try {
      const sessionSupabase = createServerSupabaseClient(request);
      const { data: { user: sessionUser } } = await sessionSupabase.auth.getUser();
      if (sessionUser) {
        resolvedClientId = sessionUser.id;
      } else {
        const allUsers = await listAllAuthUsers();
        resolvedClientId = allUsers.find((u) => u.email === validated.email)?.id ?? null;
      }
    } catch {
      // Non-fatal — proceed as an anonymous lead
    }

    const serviceList = validated.services.join(', ');
    const descriptionText = validated.description?.trim() || 'No se proporcionaron detalles adicionales.';
    const supabaseAdmin = getSupabaseAdmin();

    const { data: lead, error: leadError } = await supabaseAdmin
      .from('leads')
      .insert({
        name: validated.name,
        email: validated.email,
        phone: validated.phone?.trim() || null,
        client_type: 'persona_fisica',
        category: 'Presupuesto',
        service: serviceList,
        country: 'ES',
        urgency: 'media',
        message: descriptionText,
        state: 'new'
      })
      .select('id')
      .single();

    if (leadError || !lead?.id) {
      console.error('Error creating lead:', leadError);
      return NextResponse.json({ error: 'Error al registrar la solicitud' }, { status: 500 });
    }

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const quoteTitle = `Solicitud de presupuesto de ${validated.name}`;
    const quoteDescription = `Servicios:\n${serviceList}\n\nDetalles:\n${descriptionText}`;

    const { data: quote, error: quoteError } = await supabaseAdmin
      .from('quotes')
      .insert({
        lead_id: lead.id,
        client_id: resolvedClientId,
        title: quoteTitle,
        description: quoteDescription,
        amount_eur: 0.0,
        status: 'sent',
        stripe_checkout_id: null,
        expires_at: expiresAt,
        created_by: adminId
      })
      .select('id')
      .single();

    if (quoteError || !quote?.id) {
      console.error('Error creating quote:', quoteError);
      return NextResponse.json({ error: 'Error al guardar el presupuesto' }, { status: 500 });
    }

    // Emails: client confirmation + admin notification
    const adminEmails = process.env.ADMIN_EMAILS?.split(',').map((e) => e.trim()).filter(Boolean) ?? [];

    const clientTpl = quoteReceivedClient(validated.name, serviceList);
    await sendEmail({
      to: validated.email,
      eventType: 'quote.received',
      ...clientTpl,
      metadata: { quote_id: quote.id, lead_id: lead.id }
    });

    if (adminEmails.length) {
      const adminTpl = quoteReceivedAdmin(validated.name, validated.email, serviceList, descriptionText);
      await sendEmail({
        to: adminEmails,
        eventType: 'quote.received.admin',
        ...adminTpl,
        metadata: { quote_id: quote.id, lead_id: lead.id }
      });
    }

    notifyAdmins({
      title: `💼 Nuevo presupuesto: ${validated.name}`,
      body: serviceList.length > 80 ? serviceList.slice(0, 77) + '…' : serviceList,
      url: '/admin/quotes',
      tag: `quote-${quote.id}`,
    }).catch(() => {});

    return NextResponse.json(
      { success: true, message: 'Presupuesto creado correctamente', quoteId: quote.id },
      { status: 201 }
    );
  } catch (error) {
    console.error('Error creating quote:', error);
    return NextResponse.json({ error: 'Error al crear presupuesto' }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  try {
    const supabase = createServerSupabaseClient(request);
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
    }

    const { data: quotes, error: fetchError } = await supabase
      .from('quotes')
      .select('id,title,description,amount_eur,status,created_at,expires_at,client_id')
      .order('created_at', { ascending: false });

    if (fetchError) {
      console.error('Error fetching quotes:', fetchError);
      return NextResponse.json({ error: 'Error al obtener presupuestos' }, { status: 500 });
    }

    return NextResponse.json({ quotes: quotes ?? [] });
  } catch (error) {
    console.error('Error fetching quotes:', error);
    return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
  }
}
