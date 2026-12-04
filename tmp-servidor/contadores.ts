// Cobalt Balance — Programa de Contadores Aliados.
// Las firmas de contabilidad se registran y reciben un código COB-CPAxxx. El cliente que compra con ese código
// (cobaltbalance.com/comprar?ref=...) queda en ventas.ref, y aquí se calcula la comisión de cada firma.
// Acciones públicas: registrar, validar, mi_cuenta (código + email). Acciones de administrador: admin_datos, marcar_pagado.
// Función autónoma (no usa _shared) para poder desplegarla desde el editor del dashboard. Verify JWT: apagado.
const URL_ = (Deno.env.get('SUPABASE_URL') || '').replace(/\/$/, '');
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const ANON = Deno.env.get('SUPABASE_ANON_KEY') || '';
const ADMINS = (Deno.env.get('ADMIN_EMAILS') || 'admin@cobaltbalance.com,cobaltbalance@outlook.com').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (d: unknown, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const sh = () => { const h: Record<string, string> = { apikey: SERVICE, 'Content-Type': 'application/json' }; if (SERVICE.split('.').length === 3) h.Authorization = `Bearer ${SERVICE}`; return h; };
async function rest(path: string, init: RequestInit = {}) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { ...init, headers: { ...sh(), ...((init.headers as Record<string, string>) || {}) } });
  const t = await r.text(); let b: any = null; try { b = t ? JSON.parse(t) : null; } catch { b = t; }
  if (!r.ok) throw new Error((b && (b.message || b.error)) || `HTTP ${r.status}`);
  return b;
}
async function adminEmail(auth: string | null) {
  if (!auth) return null;
  const r = await fetch(`${URL_}/auth/v1/user`, { headers: { apikey: ANON || SERVICE, Authorization: auth } });
  if (!r.ok) return null; const u = await r.json().catch(() => null);
  return u?.email && ADMINS.includes(String(u.email).toLowerCase()) ? u.email : null;
}
const clip = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n);
const okEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
const okCode = (c: string) => /^COB-CPA[A-Z0-9]{3}$/.test(c);
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => 'COB-CPA' + Array.from(crypto.getRandomValues(new Uint8Array(3)), (x) => ABC[x % ABC.length]).join('');
const r2 = (n: number) => Math.round(n * 100) / 100;
const PW = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newPass = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (x) => PW[x % PW.length]).join('');
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
async function hashPass(pass: string, salt?: string) {
  const s = salt || hex(crypto.getRandomValues(new Uint8Array(16)).buffer);
  return s + ':' + hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s + ':' + pass)));
}
async function checkPass(pass: string, stored: string | null) {
  if (!stored || !pass) return false; const [salt] = stored.split(':');
  return (await hashPass(pass, salt)) === stored;
}
const DAY = 864e5;

// Comisión: 20% de cada pago mensual o anual mientras el cliente siga activo; 15% de una licencia permanente.
// Se puede pagar cuando el pago del cliente tiene 30 días. Si la firma escogió "descuento", ese 15%-20% no se le paga
// a la firma: el panel lo muestra como 15% a devolver al cliente.
function pagosDe(v: any) {
  if (!v.pagado_at) return [];
  const first = new Date(v.pagado_at);
  if (v.tipo !== 'mensual') return [first];
  const last = new Date(v.renovado_at || v.pagado_at);
  const out: Date[] = []; const d = new Date(first);
  while (d <= last && out.length < 120) { out.push(new Date(d)); d.setUTCMonth(d.getUTCMonth() + 1); }
  if (!out.length) out.push(first);
  return out;
}
function resumen(c: any, ventas: any[]) {
  const now = Date.now(); const hoy = new Date().toISOString().slice(0, 10);
  const rate = (v: any) => c.modo === 'descuento' ? 0.15 : v.tipo === 'permanente' ? 0.15 : 0.20;
  let ganado = 0, disponible = 0, activos = 0;
  const clientes = ventas.map((v) => {
    const pagos = pagosDe(v); const monto = Number(v.monto) || 0;
    const g = r2(pagos.length * monto * rate(v)); const d = r2(pagos.filter((p) => now - p.getTime() >= 30 * DAY).length * monto * rate(v));
    const activo = ['pagada', 'activa'].includes(v.estado) && (!v.licencia_vence || v.licencia_vence >= hoy);
    ganado += g; disponible += d; if (activo) activos++;
    return { negocio: v.negocio, paquete: v.paquete, tipo: v.tipo, monto, estado: activo ? 'activo' : (v.estado === 'cancelada' ? 'cancelado' : 'vencido'), desde: v.pagado_at, pagos: pagos.length, ganado: g };
  });
  ganado = r2(ganado); disponible = r2(disponible);
  const pagado = r2(Number(c.pagado_total) || 0);
  return { clientes, activos, ganado, disponible, pagado, por_pagar: r2(Math.max(0, disponible - pagado)), licencia_pro_gratis: activos >= 3 };
}
const ventasDe = (codes: string[]) => codes.length ? rest(`ventas?select=negocio,paquete,tipo,monto,estado,pagado_at,renovado_at,licencia_vence,ref&ref=in.(${codes.map(encodeURIComponent).join(',')})&estado=neq.pendiente&order=pagado_at.desc&limit=5000`) : Promise.resolve([]);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);
  try {
    const b = await req.json().catch(() => ({}));
    if (b.accion === 'registrar') {
      const c = { firma: clip(b.firma, 120), contacto: clip(b.contacto, 120), email: clip(b.email, 160).toLowerCase(), telefono: clip(b.telefono, 40), pueblo: clip(b.pueblo, 60),
        modo: b.modo === 'descuento' ? 'descuento' : 'comision', pago: b.pago === 'deposito' ? 'deposito' : 'paypal', pago_dato: clip(b.pago_dato, 160), directorio: b.directorio !== false, acepto: !!b.acepto };
      if (c.firma.length < 2 || c.contacto.length < 2 || !okEmail(c.email)) return json({ error: 'Escribe el nombre de la firma, tu nombre y un email válido.' }, 400);
      if (!c.acepto) return json({ error: 'Debes aceptar los términos del programa.' }, 400);
      const ya = await rest(`contadores?select=codigo,firma&email=eq.${encodeURIComponent(c.email)}&limit=1`);
      if (ya?.[0]) return json({ codigo: ya[0].codigo, firma: ya[0].firma, ya: true });
      const clave = newPass(); const clave_hash = await hashPass(clave);
      for (let i = 0; i < 6; i++) {
        const codigo = newCode();
        try {
          const { acepto, ...row } = c;
          await rest('contadores', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ ...row, codigo, clave_hash }) });
          return json({ codigo, firma: c.firma, clave });
        } catch (e) { if (!/duplicate|unique/i.test((e as Error).message)) throw e; }
      }
      return json({ error: 'No pude crear el código. Trata otra vez.' }, 500);
    }
    if (b.accion === 'validar') {
      const codigo = clip(b.codigo, 20).toUpperCase(); if (!okCode(codigo)) return json({ ok: false });
      const r = await rest(`contadores?select=firma,modo&codigo=eq.${codigo}&estado=eq.activo&limit=1`);
      return json(r?.[0] ? { ok: true, firma: r[0].firma, modo: r[0].modo } : { ok: false });
    }
    if (b.accion === 'login') {   // acceso de prueba en app.cobaltbalance.com/invitados (usuario = código)
      const codigo = clip(b.codigo, 20).toUpperCase(); if (!okCode(codigo)) return json({ ok: false });
      const r = await rest(`contadores?select=firma,clave_hash&codigo=eq.${codigo}&estado=eq.activo&limit=1`);
      return json(r?.[0] && await checkPass(clip(b.clave, 60), r[0].clave_hash) ? { ok: true, firma: r[0].firma } : { ok: false });
    }
    if (b.accion === 'comentario') {   // burbuja de comentarios de la prueba de invitados
      const texto = clip(b.texto, 4000); if (texto.length < 3) return json({ error: 'Comentario vacío' }, 400);
      const usuario = clip(b.usuario, 40); let firma = '';
      if (okCode(usuario.toUpperCase())) { const r = await rest(`contadores?select=firma&codigo=eq.${usuario.toUpperCase()}&limit=1`); firma = r?.[0]?.firma || ''; }
      const tipos = ['error', 'mejora', 'falta', 'comentario'];
      await rest('comentarios', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ usuario, firma, tipo: tipos.includes(b.tipo) ? b.tipo : 'comentario', texto,
        pantalla: clip(b.pantalla, 80), ruta: clip(b.ruta, 80), version: clip(b.version, 20), navegador: clip(b.navegador, 160) }) });
      return json({ ok: true });
    }
    if (b.accion === 'mi_cuenta') {
      const codigo = clip(b.codigo, 20).toUpperCase(); const email = clip(b.email, 160).toLowerCase();
      if (!okCode(codigo) || !okEmail(email)) return json({ error: 'Código o email incorrectos.' }, 400);
      const r = await rest(`contadores?select=*&codigo=eq.${codigo}&email=eq.${encodeURIComponent(email)}&limit=1`);
      const c = r?.[0]; if (!c) return json({ error: 'Código o email incorrectos.' }, 404); delete c.clave_hash;
      const v = await ventasDe([codigo]);
      return json({ firma: c.firma, codigo, modo: c.modo, ...resumen(c, v) });
    }
    const admin = await adminEmail(req.headers.get('authorization'));
    if (!admin) return json({ error: 'Entra de nuevo.' }, 401);
    if (b.accion === 'admin_datos') {
      const cs = await rest('contadores?select=*&order=created_at.desc&limit=2000');
      const v = await ventasDe(cs.map((c: any) => c.codigo));
      return json({ contadores: cs.map(({ clave_hash, ...c }: any) => ({ ...c, ...resumen(c, v.filter((x: any) => x.ref === c.codigo)) })) });
    }
    if (b.accion === 'comentarios') {
      return json({ comentarios: await rest('comentarios?select=*&order=created_at.desc&limit=1000') });
    }
    if (b.accion === 'nueva_clave') {   // el administrador le genera una contraseña nueva a una firma
      const codigo = clip(b.codigo, 20).toUpperCase(); if (!okCode(codigo)) return json({ error: 'Código incorrecto.' }, 400);
      const clave = newPass();
      await rest(`contadores?codigo=eq.${codigo}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ clave_hash: await hashPass(clave) }) });
      return json({ ok: true, clave });
    }
    if (b.accion === 'marcar_pagado') {
      const codigo = clip(b.codigo, 20).toUpperCase(); const monto = Number(b.monto);
      if (!okCode(codigo) || !(monto > 0)) return json({ error: 'Datos incorrectos.' }, 400);
      const r = await rest(`contadores?select=pagado_total&codigo=eq.${codigo}&limit=1`); if (!r?.[0]) return json({ error: 'No existe.' }, 404);
      await rest(`contadores?codigo=eq.${codigo}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ pagado_total: r2((Number(r[0].pagado_total) || 0) + monto), ultimo_pago: new Date().toISOString() }) });
      return json({ ok: true });
    }
    if (b.accion === 'estado') {
      const codigo = clip(b.codigo, 20).toUpperCase(); const estado = b.estado === 'inactivo' ? 'inactivo' : 'activo';
      await rest(`contadores?codigo=eq.${codigo}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ estado }) });
      return json({ ok: true });
    }
    return json({ error: 'Acción desconocida' }, 400);
  } catch (e) { return json({ error: (e as Error).message }, 500); }
});
