export const CASE_STATE_LABELS: Record<string, string> = {
  nuevo: 'Nuevo',
  docs_pendientes: 'Documentacion pendiente',
  docs_recibidos: 'Documentacion recibida',
  en_tramitacion: 'En tramitacion',
  pendiente_externo: 'Pendiente de organismo',
  resolucion_recibida: 'Resolucion recibida',
  entregado: 'Entregado',
  finalizado: 'Finalizado',
  pendiente_documentacion: 'Pendiente documentacion',
  en_revision: 'En revision',
  en_proceso: 'En proceso',
  presentado: 'Presentado'
};

export const CASE_PROGRESS_STATES = [
  'nuevo',
  'docs_pendientes',
  'docs_recibidos',
  'en_tramitacion',
  'pendiente_externo',
  'resolucion_recibida',
  'entregado',
  'finalizado'
] as const;

// Cubre nombres de estado legacy y actuales — un caso puede estar en
// cualquiera de los dos segun cuando se creo (ver CASE_LEGACY_TO_CURRENT_STATE).
export const CASE_STATE_COLORS: Record<string, string> = {
  nuevo: 'bg-slate-100 text-slate-800',
  docs_pendientes: 'bg-amber-100 text-amber-800',
  docs_recibidos: 'bg-blue-100 text-blue-800',
  en_tramitacion: 'bg-purple-100 text-purple-800',
  pendiente_externo: 'bg-cyan-100 text-cyan-800',
  resolucion_recibida: 'bg-emerald-100 text-emerald-800',
  entregado: 'bg-green-100 text-green-800',
  finalizado: 'bg-gray-100 text-gray-600',
  pendiente_documentacion: 'bg-amber-100 text-amber-800',
  en_revision: 'bg-blue-100 text-blue-800',
  en_proceso: 'bg-purple-100 text-purple-800',
  presentado: 'bg-green-100 text-green-800',
};

export const CASE_LEGACY_TO_CURRENT_STATE: Record<string, string> = {
  pendiente_documentacion: 'docs_pendientes',
  en_revision: 'docs_recibidos',
  en_proceso: 'en_tramitacion',
  presentado: 'pendiente_externo'
};

export const CASE_ACTION_GROUPS = {
  pendingDocs: ['docs_pendientes', 'pendiente_documentacion'],
  docsToReview: ['docs_recibidos', 'en_revision'],
  inProgress: ['en_tramitacion', 'en_proceso'],
  waitingExternal: ['pendiente_externo', 'presentado'],
  readyToDeliver: ['resolucion_recibida'],
  delivered: ['entregado'],
  closed: ['finalizado']
} as const;

export function countCaseStates(counts: Record<string, number>, states: readonly string[]) {
  return states.reduce((total, state) => total + (counts[state] ?? 0), 0);
}

export function normalizeCaseStateForProgress(state: string) {
  return CASE_LEGACY_TO_CURRENT_STATE[state] ?? state;
}

export function isOperationallyActiveCase(state: string) {
  return ![...CASE_ACTION_GROUPS.delivered, ...CASE_ACTION_GROUPS.closed].some((finalState) => finalState === state);
}
