'use client';

import { useState } from 'react';
import { Loader2, CheckCircle2, AlertCircle, Gift } from 'lucide-react';

export function HoldedTrialRequestForm() {
  const [companyName, setCompanyName] = useState('');
  const [needs, setNeeds] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [alreadyPending, setAlreadyPending] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit() {
    setSending(true);
    setError('');
    try {
      const res = await fetch('/api/integrations/holded/request-trial', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyName: companyName || undefined, needs: needs || undefined }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'No se pudo enviar la solicitud');
        return;
      }
      setSent(true);
      setAlreadyPending(Boolean(data.alreadyPending));
    } catch {
      setError('No se pudo conectar con el servidor');
    } finally {
      setSending(false);
    }
  }

  if (sent) {
    return (
      <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
        <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
        <div>
          {alreadyPending
            ? 'Ya tenías una solicitud pendiente — te contactaremos en menos de 24 horas hábiles.'
            : 'Solicitud enviada. Te abriremos una prueba gratuita de Holded de 14 días y te avisaremos por email en menos de 24 horas hábiles.'}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <label className="mb-1.5 block text-sm font-medium text-[#3d3528]">
          Nombre de tu empresa o actividad (opcional)
        </label>
        <input
          type="text"
          value={companyName}
          onChange={(e) => setCompanyName(e.target.value)}
          placeholder="Ej. Sigmaknot SL"
          className="w-full rounded-xl border border-[#e8dfc8] bg-white px-4 py-3 text-sm text-[#3d3528] placeholder:text-[#c8b89a] focus:border-[#c88b25] focus:outline-none focus:ring-2 focus:ring-[#c88b25]/20"
        />
      </div>
      <div>
        <label className="mb-1.5 block text-sm font-medium text-[#3d3528]">
          ¿Algo que debamos saber? (opcional)
        </label>
        <textarea
          value={needs}
          onChange={(e) => setNeeds(e.target.value)}
          rows={2}
          placeholder="Ej. vengo de otro programa de facturación"
          className="w-full rounded-xl border border-[#e8dfc8] bg-white px-4 py-3 text-sm text-[#3d3528] placeholder:text-[#c8b89a] focus:border-[#c88b25] focus:outline-none focus:ring-2 focus:ring-[#c88b25]/20"
        />
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <AlertCircle size={14} className="mt-0.5 shrink-0" />
          {error}
        </div>
      )}

      <button
        type="button"
        onClick={handleSubmit}
        disabled={sending}
        className="inline-flex items-center gap-2 rounded-xl bg-[#c88b25] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#b07820] disabled:pointer-events-none disabled:opacity-50"
      >
        {sending ? <Loader2 size={14} className="animate-spin" /> : <Gift size={14} />}
        {sending ? 'Enviando…' : 'Pedir prueba gratuita de 14 días'}
      </button>
    </div>
  );
}
