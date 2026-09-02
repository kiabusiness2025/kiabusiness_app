import { Users } from 'lucide-react';
import { fetchWithCookies } from '@/lib/utils/server-fetch';
import { AdminUsersTable, type AdminUser } from '@/components/admin/AdminUsersTable';

interface UsersResponse {
  users: AdminUser[];
  total: number;
  counts: { admins: number; clients: number; inactive: number };
}

async function getUsers(): Promise<UsersResponse> {
  // IMP-040: primera pagina server-rendered (25 filas); el resto de paginas,
  // busqueda y filtros se cargan desde AdminUsersTable via fetch al cliente.
  const data = await fetchWithCookies<UsersResponse>('/api/admin/users?page=1&pageSize=25');
  return data ?? { users: [], total: 0, counts: { admins: 0, clients: 0, inactive: 0 } };
}

export default async function AdminUsersPage() {
  const { users, total, counts } = await getUsers();

  return (
    <main className="min-h-screen bg-[#f8f4eb] py-8">
      <div className="mx-auto max-w-7xl px-6">

        {/* Header */}
        <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.28em] text-[#c88b25]">Gestión de accesos</p>
            <h1 className="mt-1 flex items-center gap-2 font-serif text-2xl font-bold text-[#07111d]">
              <Users className="h-6 w-6 text-[#d7a33a]" /> Usuarios
            </h1>
          </div>
          <div className="flex items-center gap-5 text-sm text-[#29384a]">
            <span><strong className="font-serif text-xl font-bold text-[#07111d]">{counts.clients}</strong> clientes</span>
            <span><strong className="font-serif text-xl font-bold text-[#07111d]">{counts.admins}</strong> admins</span>
            {counts.inactive > 0 && (
              <span className="text-xs text-gray-500"><strong>{counts.inactive}</strong> inactivos</span>
            )}
          </div>
        </div>

        <AdminUsersTable initialUsers={users} initialTotal={total} initialCounts={counts} />
      </div>
    </main>
  );
}
