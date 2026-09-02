import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createServerSupabaseClient, getSupabaseAdmin } from '@/lib/integrations/supabase';
import { sendEmail } from '@/lib/email/send';
import { quoteResponded } from '@/lib/email/templates';
import { getStripeClient, toStripeAscii } from '@/lib/integrations/stripe';
import { getPublicAppUrl } from '@/lib/utils/app-url';

const quoteUpdateSchema = z
  .object({
    amount_eur: z.number().nonnegative().optional(),
    status: z.enum(['draft', 'sent', 'accepted', 'paid', 'expired']).optional(),
    expires_at: z.string().datetime().optional()
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Debe enviar al menos un campo para actualizar'
  });

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const paramsData = await params;
    const sessionSupabase = createServerSupabaseClient(request);
    const { data: { user }, error: authError } = await sessionSupabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
    }

    const adminSupabase = getSupabaseAdmin();
    const { data: profile, error: profileError } = await adminSupabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .single();

    if (profileError || (profile?.role !== 'admin' && profile?.role !== 'owner')) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 403 });
    }

    const body = await request.json();
    const parseResult = quoteUpdateSchema.safeParse(body);

    if (!parseResult.success) {
      return NextResponse.json(
        { error: parseResult.error.issues[0]?.message ?? 'Datos de entrada inválidos' },
        { status: 400 }
      );
    }

    // Fetch current quote state before update (for email triggers)
    const { data: currentQuote } = await adminSupabase
      .from('quotes')
      .select('status,amount_eur,lead_id,client_id,expires_at,title,description')
      .eq('id', paramsData.id)
      .single();

    const updates: Record<string, unknown> = {};
    if (parseResult.data.amount_eur !== undefined) updates.amount_eur = parseResult.data.amount_eur;
    if (parseResult.data.status) updates.status = parseResult.data.status;
    if (parseResult.data.expires_at) updates.expires_at = parseResult.data.expires_at;

    const { data: updatedQuote, error: updateError } = await adminSupabase
      .from('quotes')
      .update(updates)
      .eq('id', paramsData.id)
      .select('id,title,amount_eur,status,expires_at,client_id,lead_id')
      .single();

    if (updateError || !updatedQuote) {
      console.error('Quote update failed:', updateError);
      return NextResponse.json({ error: 'No se pudo actualizar el presupuesto' }, { status: 500 });
    }

    // ── Email: quote responded (admin set amount + status sent) ─────────────
    // Always includes a direct Stripe payment link — the "lead anonimo" case
    // (client_id null, the common path for the public solicitar-presupuesto
    // form) has no way to log in and see /dashboard/presupuestos, so relying
    // on that link left every anonymous-lead quote unpayable once priced.
    const newAmount = Number(updates.amount_eur ?? currentQuote?.amount_eur ?? 0);
    const newStatus = (updates.status ?? currentQuote?.status) as string;

    if (newStatus === 'sent' && newAmount > 0 && currentQuote?.amount_eur !== newAmount) {
      const { data: lead } = await adminSupabase
        .from('leads')
        .select('email,name')
        .eq('id', updatedQuote.lead_id)
        .single();

      if (lead?.email) {
        let stripeUrl: string | null = null;
        try {
          const stripe = getStripeClient();
          const appUrl = getPublicAppUrl();
          const session = await stripe.checkout.sessions.create({
            mode: 'payment',
            client_reference_id: paramsData.id,
            customer_email: lead.email,
            metadata: { quote_id: paramsData.id },
            line_items: [
              {
                price_data: {
                  currency: 'eur',
                  product_data: {
                    name: toStripeAscii(currentQuote?.title ?? updatedQuote.title),
                    description: currentQuote?.description ? toStripeAscii(currentQuote.description) : undefined
                  },
                  unit_amount: Math.round(newAmount * 100)
                },
                quantity: 1
              }
            ],
            success_url: `${appUrl}/gracias/pago`,
            cancel_url: `${appUrl}/dashboard/presupuestos`,
            ...(updatedQuote.expires_at
              ? { expires_at: Math.min(Math.floor(new Date(updatedQuote.expires_at).getTime() / 1000), Math.floor(Date.now() / 1000) + 30 * 86400) }
              : {})
          });
          stripeUrl = session.url;
          await adminSupabase.from('quotes').update({ stripe_checkout_id: session.id }).eq('id', paramsData.id);
        } catch (err) {
          console.error('[quotes PATCH] stripe session creation failed:', err);
        }

        const tpl = quoteResponded(lead.name ?? 'Cliente', newAmount, updatedQuote.expires_at, stripeUrl);
        await sendEmail({
          to: lead.email,
          eventType: 'quote.responded',
          ...tpl,
          metadata: { quote_id: paramsData.id }
        });
      }
    }

    return NextResponse.json({ quote: updatedQuote });
  } catch (error) {
    console.error('Quote PATCH error:', error);
    return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
  }
}
