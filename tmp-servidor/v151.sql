-- =========================================================
-- v1.5.1: Registro de pruebas y panel de administrador
-- =========================================================
-- Cada instalación (o navegador de la versión web) que empieza la prueba deja sus datos de contacto.
-- Solo las Edge Functions (llave de servicio) leen y escriben esta tabla.
create table if not exists public.pruebas (
  install_id      text primary key,
  nombre          text,
  negocio         text,
  email           text,
  telefono        text,
  pueblo          text,
  origen          text,
  plataforma      text,
  version         text,
  prueba_desde    date,
  estado          text,          -- trial | locked | licensed | grace | practice
  plan            text,
  licencia_tipo   text,
  licencia_vence  date,
  licencia_ref    text,
  empresa         text,          -- nombre de la empresa dentro del programa
  registrado_at   timestamptz,
  ultima_vez      timestamptz not null default now(),
  dias_usado      int not null default 1,
  created_at      timestamptz not null default now()
);
alter table public.pruebas enable row level security;   -- sin políticas: nadie entra con la llave pública

-- Resumen de las empresas en la nube (miembros y última actividad), solo para el panel
create or replace function public.admin_resumen_orgs()
returns table(org_id uuid, miembros jsonb, registros bigint, ultimo_cambio timestamptz)
language sql security definer set search_path = public as $$
  select o.id,
    coalesce((select jsonb_agg(jsonb_build_object('email', u.email, 'rol', m.role) order by m.created_at)
              from org_members m join auth.users u on u.id = m.user_id where m.org_id = o.id), '[]'::jsonb),
    (select count(*) from records r where r.org_id = o.id and not r.deleted),
    (select max(r.server_updated_at) from records r where r.org_id = o.id)
  from orgs o;
$$;
revoke all on function public.admin_resumen_orgs() from public, anon, authenticated;
grant execute on function public.admin_resumen_orgs() to service_role;

-- =========================================================
-- v1.6: Compra de licencias con PayPal
-- =========================================================
create table if not exists public.ventas (
  id              uuid primary key default gen_random_uuid(),
  created_at      timestamptz not null default now(),
  estado          text not null default 'pendiente',   -- pendiente | pagada | activa | cancelada
  paquete         text not null,                        -- basico | negocio | pro | empresa
  tipo            text not null,                        -- mensual | anual | permanente
  monto           numeric(10,2) not null,
  negocio         text not null,
  email           text not null,
  telefono        text,
  paypal_order    text,
  paypal_sub      text,
  pagador         text,                                 -- email de PayPal de quien pagó
  licencia_ref    text unique,
  licencia_key    text,
  licencia_vence  date,
  pagado_at       timestamptz,
  renovado_at     timestamptz
);
alter table public.ventas enable row level security;  -- solo las Edge Functions

create table if not exists public.config (
  clave text primary key,
  valor jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.config enable row level security;
