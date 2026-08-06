import { describe, expect, it } from 'vitest';
import {
  holdedDemoRequestAdmin,
  holdedDemoRequested,
  quoteReceivedAdmin,
} from '@/lib/email/templates';

describe('public form email flows', () => {
  it('renders the migration review confirmation without trial copy', () => {
    const mail = holdedDemoRequested('Ksenia', 'ACME SL', 'migration_review');

    expect(mail.subject).toContain('revisión inicial Holded');
    expect(mail.html).toContain('revisión inicial para Holded');
    expect(mail.html).not.toContain('prueba Holded de 14 días');
  });

  it('renders the migration review admin notification with the correct context', () => {
    const mail = holdedDemoRequestAdmin({
      name: 'Ksenia',
      email: 'test@example.com',
      phone: '+34 600 000 000',
      companyName: 'ACME SL',
      needs: 'Necesitamos migrar contabilidad e inventario.',
      requestType: 'migration_review',
      demoId: 'demo-123',
    });

    expect(mail.subject).toContain('revisión inicial');
    expect(mail.html).toContain('migración, implantación o formación en Holded');
    expect(mail.html).toContain('+34 600 000 000');
  });

  it('includes the phone number in quote admin notifications when provided', () => {
    const mail = quoteReceivedAdmin(
      'Ksenia',
      'test@example.com',
      'Migración Holded',
      'Necesitamos propuesta.',
      '+34 600 000 000'
    );

    expect(mail.html).toContain('Teléfono');
    expect(mail.html).toContain('+34 600 000 000');
  });
});
