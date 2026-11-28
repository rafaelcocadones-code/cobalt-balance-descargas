// functions/_shared/db.ts
var SUPABASE_URL = (Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "");
var SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
function serviceHeaders() {
  const h = {
    apikey: SERVICE_KEY,
    "Content-Type": "application/json"
  };
  if (SERVICE_KEY.split(".").length === 3) h.Authorization = `Bearer ${SERVICE_KEY}`;
  return h;
}
var cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, mcp-protocol-version, mcp-session-id, accept",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS, DELETE"
};
function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...cors,
      "Content-Type": "application/json",
      ...extra
    }
  });
}
async function rest(path, init = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      ...serviceHeaders(),
      ...init.headers || {}
    }
  });
  const txt = await res.text();
  let body = null;
  try {
    body = txt ? JSON.parse(txt) : null;
  } catch {
    body = txt;
  }
  if (!res.ok) throw new Error(body && (body.message || body.error) || `HTTP ${res.status}`);
  return body;
}
async function authUser(authorization) {
  if (!authorization || !/^Bearer\s+\S+/.test(authorization)) return null;
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: {
      apikey: SERVICE_KEY,
      Authorization: authorization
    }
  });
  if (!res.ok) return null;
  const u = await res.json();
  return u && u.id ? u : null;
}

// functions/admin/index.ts
var ANON = Deno.env.get("SUPABASE_ANON_KEY") || "";
var ADMINS = (Deno.env.get("ADMIN_EMAILS") || "admin@cobaltbalance.com,cobaltbalance@outlook.com").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
var isAdmin = (email) => !!email && ADMINS.includes(email.toLowerCase());
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", {
    headers: cors
  });
  if (req.method !== "POST") return json({
    error: "M\xE9todo no permitido"
  }, 405);
  try {
    const b = await req.json().catch(() => ({}));
    if (b.accion === "entrar") {
      const email = String(b.email || "").trim().toLowerCase();
      if (!isAdmin(email)) return json({
        error: "Esta cuenta no tiene acceso al panel."
      }, 403);
      const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
        method: "POST",
        headers: {
          apikey: ANON,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          email,
          password: String(b.password || "")
        })
      });
      const t = await r.json().catch(() => ({}));
      if (!r.ok || !t.access_token) return json({
        error: "Email o contrase\xF1a incorrectos."
      }, 401);
      return json({
        token: t.access_token,
        refresh: t.refresh_token,
        email
      });
    }
    if (b.accion === "renovar") {
      const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
        method: "POST",
        headers: {
          apikey: ANON,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          refresh_token: String(b.refresh || "")
        })
      });
      const t = await r.json().catch(() => ({}));
      if (!r.ok || !t.access_token || !isAdmin(t.user?.email)) return json({
        error: "Entra de nuevo."
      }, 401);
      return json({
        token: t.access_token,
        refresh: t.refresh_token,
        email: t.user.email
      });
    }
    const user = await authUser(req.headers.get("authorization"));
    if (!user || !isAdmin(user.email)) return json({
      error: "Entra de nuevo."
    }, 401);
    if (b.accion === "datos") {
      const [pruebas, orgs, resumen, ventas] = await Promise.all([
        rest("pruebas?select=*&order=created_at.desc&limit=5000"),
        rest("orgs?select=id,name,plan,max_users,license_id,license_exp,trial_ends,created_at&order=created_at.desc&limit=5000"),
        rest("rpc/admin_resumen_orgs", {
          method: "POST",
          body: "{}"
        }),
        rest("ventas?select=id,created_at,estado,paquete,tipo,monto,negocio,email,telefono,pagador,licencia_ref,licencia_vence,pagado_at,paypal_sub&estado=neq.pendiente&order=created_at.desc&limit=5000").catch(() => [])
      ]);
      const extra = new Map((resumen || []).map((r) => [
        r.org_id,
        r
      ]));
      return json({
        pruebas,
        ventas,
        orgs: (orgs || []).map((o) => ({
          ...o,
          ...extra.get(o.id) || {}
        })),
        ahora: (/* @__PURE__ */ new Date()).toISOString()
      });
    }
    return json({
      error: "Acci\xF3n desconocida"
    }, 400);
  } catch (e) {
    return json({
      error: e.message
    }, 500);
  }
});
