import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AlertCircle, ArrowLeft, CheckCircle2, ClipboardCheck, Clock, Download, FolderOpen, Info, MessageSquare, FileText, Image as ImageIcon, Mic, Video } from 'lucide-react';
import { DocumentUpload } from '@/components/cases/DocumentUpload';
import { DeliverableRow } from '@/components/cases/DeliverableRow';
import { CaseMessageThread } from '@/components/cases/CaseMessageThread';
import { CASE_PROGRESS_STATES, CASE_STATE_LABELS, CASE_STATE_COLORS, normalizeCaseStateForProgress } from '@/lib/utils/case-states';
import { fetchWithCookies } from '@/lib/utils/server-fetch';

interface CaseDetail {
  id: string;
  category: string;
  service: string;
  state: string;
  opened_at: string;
  closed_at: string | null;
  docs_checklist: string[] | null;
}

interface Document {
  id: string;
  original_name: string;
  state: string;
  created_at: string;
  uploaded_by_role?: string;
}

interface Message {
  id: string;
  body: string;
  sender_role: string;
  created_at: string;
  profiles: { full_name: string | null } | null;
}

interface WaAttachment {
  id: string;
  direction: 'inbound' | 'outbound';
  body: string;
  media_url: string;
  media_type: string;
  created_at: string;
}

interface StateGuide {
  icon: 'alert' | 'clock' | 'check' | 'info';
  title: string;
  desc: string;
  borderColor: string;
  bgColor: string;
  iconColor: string;
}

const STATE_GUIDE: Record<string, StateGuide> = {
  nuevo: {
    icon: 'info',
    title: 'Expediente abierto',
    desc: 'Hemos creado tu expediente y estamos preparando el siguiente paso operativo. Te avisaremos si necesitamos documentación o alguna confirmación.',
    borderColor: 'border-slate-200',
    bgColor: 'bg-slate-50',
    iconColor: 'text-slate-500'
  },
  docs_pendientes: {
    icon: 'alert',
    title: 'Necesitamos tu documentación para continuar',
    desc: 'Para poder gestionar tu expediente, sube los documentos que te hemos indicado. Si tienes dudas sobre qué necesitas, pregúntanos en el hilo de mensajes.',
    borderColor: 'border-amber-200',
    bgColor: 'bg-amber-50',
    iconColor: 'text-amber-500'
  },
  docs_recibidos: {
    icon: 'clock',
    title: 'Documentación recibida',
    desc: 'Hemos recibido tus documentos y los estamos revisando. Te avisaremos si necesitamos algo adicional.',
    borderColor: 'border-blue-200',
    bgColor: 'bg-blue-50',
    iconColor: 'text-blue-500'
  },
  en_tramitacion: {
    icon: 'info',
    title: 'Tu trámite está en curso',
    desc: 'Hemos iniciado la gestión de tu expediente. Te informaremos de cada avance relevante.',
    borderColor: 'border-purple-200',
    bgColor: 'bg-purple-50',
    iconColor: 'text-purple-500'
  },
  pendiente_externo: {
    icon: 'clock',
    title: 'Pendiente de respuesta externa',
    desc: 'El expediente depende ahora de un organismo, proveedor o respuesta externa. Lo estamos monitorizando y te avisaremos cuando haya novedades.',
    borderColor: 'border-cyan-200',
    bgColor: 'bg-cyan-50',
    iconColor: 'text-cyan-500'
  },
  resolucion_recibida: {
    icon: 'info',
    title: 'Resolución recibida',
    desc: 'Ya tenemos una respuesta o resolución. Estamos preparando la revisión final y la entrega correspondiente.',
    borderColor: 'border-emerald-200',
    bgColor: 'bg-emerald-50',
    iconColor: 'text-emerald-500'
  },
  entregado: {
    icon: 'check',
    title: 'Servicio entregado',
    desc: 'El resultado del servicio ya está preparado o entregado. Revisa los documentos finales y escríbenos si necesitas alguna aclaración.',
    borderColor: 'border-green-200',
    bgColor: 'bg-green-50',
    iconColor: 'text-green-500'
  },
  pendiente_documentacion: {
    icon: 'alert',
    title: 'Necesitamos tu documentación para continuar',
    desc: 'Para poder gestionar tu expediente, sube los documentos que te hemos indicado. Si tienes dudas sobre qué necesitas, pregúntanos en el hilo de mensajes.',
    borderColor: 'border-amber-200',
    bgColor: 'bg-amber-50',
    iconColor: 'text-amber-500'
  },
  en_revision: {
    icon: 'clock',
    title: 'Estamos revisando tu documentación',
    desc: 'Hemos recibido tus documentos y los estamos analizando. Te avisaremos si necesitamos algo adicional. No necesitas hacer nada más por ahora.',
    borderColor: 'border-blue-200',
    bgColor: 'bg-blue-50',
    iconColor: 'text-blue-500'
  },
  en_proceso: {
    icon: 'info',
    title: 'Tu trámite está en curso',
    desc: 'Hemos iniciado la gestión de tu expediente ante el organismo correspondiente. Te informaremos de cada avance relevante.',
    borderColor: 'border-purple-200',
    bgColor: 'bg-purple-50',
    iconColor: 'text-purple-500'
  },
  presentado: {
    icon: 'info',
    title: 'Trámite presentado',
    desc: 'Tu expediente ha sido presentado ante el organismo competente. Estamos monitorizando la resolución y te avisaremos en cuanto tengamos novedades.',
    borderColor: 'border-green-200',
    bgColor: 'bg-green-50',
    iconColor: 'text-green-500'
  },
  finalizado: {
    icon: 'check',
    title: 'Expediente completado',
    desc: 'Tu trámite ha finalizado con éxito. Puedes encontrar todos los documentos finales en la sección de abajo. Si necesitas algo más, contacta con nosotros.',
    borderColor: 'border-gray-200',
    bgColor: 'bg-gray-50',
    iconColor: 'text-gray-500'
  }
};

const STEPS = CASE_PROGRESS_STATES;

const STEP_LABELS: Record<string, string> = {
  nuevo: 'Abierto',
  docs_pendientes: 'Docs.',
  docs_recibidos: 'Recibido',
  en_tramitacion: 'Trámite',
  pendiente_externo: 'Espera',
  resolucion_recibida: 'Resolución',
  entregado: 'Entregado',
  finalizado: 'Finalizado'
};


export default async function CaseDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const [casesData, docsData, messagesData, waData] = await Promise.all([
    fetchWithCookies('/api/cases'),
    fetchWithCookies(`/api/cases/${id}/documents`),
    fetchWithCookies(`/api/cases/${id}/messages`),
    fetchWithCookies(`/api/cases/${id}/whatsapp-attachments`),
  ]);

  const caseItem = (casesData?.cases as CaseDetail[] | undefined)?.find((c) => c.id === id);
  if (!caseItem) notFound();

  const allDocuments: Document[] = docsData?.documents ?? [];
  const documents = allDocuments.filter((d) => d.uploaded_by_role !== 'admin');
  const deliverables = allDocuments.filter((d) => d.uploaded_by_role === 'admin');
  const messages: Message[] = messagesData?.messages ?? [];
  const waAttachments: WaAttachment[] = waData?.attachments ?? [];

  const guide = STATE_GUIDE[caseItem.state] ?? STATE_GUIDE.en_proceso;
  const progressState = normalizeCaseStateForProgress(caseItem.state);
  const currentStepIndex = STEPS.indexOf(progressState as typeof STEPS[number]);

  const uploadedCount = documents.length;
  const reviewedCount = documents.filter((d) => d.state === 'revisado').length;
  const checklist = Array.isArray(caseItem.docs_checklist) ? caseItem.docs_checklist : [];

  return (
    <main className="min-h-screen bg-[#f8f4eb] py-10">
      <div className="mx-auto max-w-4xl px-6">

        {/* Back */}
        <div className="mb-6 flex items-center gap-3 text-sm font-semibold text-[#061321]">
          <ArrowLeft className="h-4 w-4" />
          <Link href="/dashboard/expedientes" className="underline underline-offset-4">Mis expedientes</Link>
        </div>

        {/* Case header */}
        <div className="rounded-2xl border border-[#d8cbb5] bg-white p-6 shadow-sm">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-center gap-4">
              <div className="rounded-xl bg-[#c88b25]/10 p-3 text-[#c88b25]">
                <FolderOpen className="h-6 w-6" />
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-[#c88b25]">{caseItem.category}</p>
                <h1 className="mt-1 font-serif text-xl font-bold text-[#07111d]">{caseItem.service}</h1>
                <p className="mt-1 text-xs text-[#29384a]">
                  Abierto el {new Date(caseItem.opened_at).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' })}
                </p>
              </div>
            </div>
            <span className={`self-start rounded-full px-3 py-1.5 text-xs font-semibold ${CASE_STATE_COLORS[caseItem.state] ?? 'bg-gray-100 text-gray-600'}`}>
              {CASE_STATE_LABELS[caseItem.state] ?? caseItem.state}
            </span>
          </div>

          {/* Progress bar */}
          <div className="mt-6">
            <div className="flex items-center justify-between">
              {STEPS.map((step, i) => {
                const done = currentStepIndex > i;
                const active = currentStepIndex === i;
                return (
                  <div key={step} className="flex flex-1 items-center">
                    <div className="flex flex-col items-center">
                      <div className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold transition-colors ${
                        done ? 'bg-[#d7a33a] text-[#061321]' :
                        active ? 'bg-[#d7a33a] text-[#061321] ring-2 ring-[#d7a33a]/30' :
                        'bg-[#e8dfc9] text-[#29384a]'
                      }`}>
                        {done ? '✓' : i + 1}
                      </div>
                      <p className={`mt-1 hidden text-[10px] font-semibold sm:block ${active ? 'text-[#07111d]' : 'text-[#29384a]'}`}>
                        {STEP_LABELS[step]}
                      </p>
                    </div>
                    {i < STEPS.length - 1 && (
                      <div className={`h-0.5 flex-1 mx-1 ${done ? 'bg-[#d7a33a]' : 'bg-[#e8dfc9]'}`} />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* State guidance */}
        <div className={`mt-4 rounded-2xl border p-5 ${guide.bgColor} ${guide.borderColor}`}>
          <div className="flex items-start gap-3">
            <div className={`mt-0.5 shrink-0 ${guide.iconColor}`}>
              {guide.icon === 'alert' && <AlertCircle className="h-5 w-5" />}
              {guide.icon === 'clock' && <Clock className="h-5 w-5" />}
              {guide.icon === 'check' && <CheckCircle2 className="h-5 w-5" />}
              {guide.icon === 'info' && <Info className="h-5 w-5" />}
            </div>
            <div className="flex-1">
              <p className="font-semibold text-[#07111d]">{guide.title}</p>
              <p className="mt-1 text-sm text-[#29384a]">{guide.desc}</p>
              {uploadedCount > 0 && caseItem.state !== 'finalizado' && (
                <p className="mt-2 text-xs text-[#29384a]">
                  {uploadedCount} documento{uploadedCount !== 1 ? 's' : ''} subido{uploadedCount !== 1 ? 's' : ''}
                  {reviewedCount > 0 && ` · ${reviewedCount} revisado${reviewedCount !== 1 ? 's' : ''}`}
                </p>
              )}
            </div>
          </div>
        </div>

        {checklist.length > 0 && (
          <div className="mt-4 rounded-2xl border border-[#d8cbb5] bg-white p-5 shadow-sm">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ClipboardCheck className="h-4 w-4 text-[#c88b25]" />
                <p className="text-xs font-bold uppercase tracking-widest text-[#c88b25]">Documentacion solicitada</p>
              </div>
              <span className="rounded-full bg-[#f8f4eb] px-3 py-1 text-xs font-semibold text-[#29384a]">
                {uploadedCount} subido{uploadedCount !== 1 ? 's' : ''}
              </span>
            </div>
            <ul className="space-y-2">
              {checklist.map((item, index) => (
                <li key={`${item}-${index}`} className="flex gap-3 rounded-xl border border-[#f0e8d8] bg-[#f8f4eb] px-4 py-3 text-sm text-[#29384a]">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#d7a33a]/15 text-xs font-bold text-[#c88b25]">
                    {index + 1}
                  </span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Main grid */}
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className="rounded-2xl border border-[#d8cbb5] bg-white p-6 shadow-sm">
            <DocumentUpload caseId={id} initialDocuments={documents} />
          </div>
          <div className="rounded-2xl border border-[#d8cbb5] bg-white p-6 shadow-sm">
            <CaseMessageThread caseId={id} initialMessages={messages} currentRole="client" />
          </div>
        </div>

        {/* Deliverables from advisory team */}
        {deliverables.length > 0 && (
          <div className="mt-4 rounded-2xl border border-[#d7a33a]/50 bg-amber-50/30 p-6 shadow-sm">
            <div className="mb-4 flex items-center gap-2">
              <Download className="h-4 w-4 text-[#c88b25]" />
              <p className="text-xs font-bold uppercase tracking-widest text-[#c88b25]">
                Entregables de tu asesoría
              </p>
              <span className="ml-auto rounded-full bg-[#d7a33a]/15 px-2.5 py-0.5 text-xs font-semibold text-[#c88b25]">
                {deliverables.length} archivo{deliverables.length !== 1 ? 's' : ''}
              </span>
            </div>
            <p className="mb-4 text-sm text-[#29384a]">
              Tu equipo de asesoría ha preparado estos documentos como resultado de tu trámite.
            </p>
            <div className="space-y-2">
              {deliverables.map((doc) => (
                <DeliverableRow key={doc.id} doc={doc} />
              ))}
            </div>
          </div>
        )}

        {/* WhatsApp attachments */}
        {waAttachments.length > 0 && (
          <div className="mt-4 rounded-2xl border border-[#d8cbb5] bg-white p-6 shadow-sm">
            <div className="mb-4 flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-[#25D366]" />
              <p className="text-xs font-bold uppercase tracking-widest text-[#c88b25]">
                Archivos enviados por WhatsApp
              </p>
              <span className="ml-auto rounded-full bg-[#f8f4eb] px-2.5 py-0.5 text-xs font-semibold text-[#29384a]">
                {waAttachments.length}
              </span>
            </div>
            <div className="space-y-2">
              {waAttachments.map((att) => {
                const isImage = att.media_type === 'image';
                const isAudio = att.media_type === 'audio';
                const isVideo = att.media_type === 'video';
                const Icon = isImage ? ImageIcon : isAudio ? Mic : isVideo ? Video : FileText;
                const label = isImage ? 'Imagen' : isAudio ? 'Audio' : isVideo ? 'Vídeo' : 'Documento';
                const caption = att.body.startsWith('[') ? label : att.body;
                return (
                  <div key={att.id} className="flex items-center gap-3 rounded-xl border border-[#f0e8d8] bg-[#f8f4eb] px-4 py-3">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#25D366]/10">
                      <Icon className="h-4 w-4 text-[#1a9e4a]" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-[#07111d]">{caption}</p>
                      <p className="text-[10px] text-[#29384a]/50">
                        {new Date(att.created_at).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' })}
                        {' · '}{att.direction === 'inbound' ? 'Enviado por ti' : 'Enviado por EXPERT'}
                      </p>
                    </div>
                    <a
                      href={att.media_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0 rounded-lg border border-[#d8cbb5] bg-white px-3 py-1.5 text-xs font-semibold text-[#07111d] hover:bg-[#f0e9d8] transition"
                    >
                      {isImage ? 'Ver' : 'Descargar'}
                    </a>
                  </div>
                );
              })}
            </div>
          </div>
        )}

      </div>
    </main>
  );
}
