// supabase/functions/_shared/db.ts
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

// supabase/functions/registro/index.ts
var clip = (v, n) => {
  const s = String(v ?? "").trim();
  return s ? s.slice(0, n) : null;
};
var date = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : null;
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", {
    headers: cors
  });
  if (req.method !== "POST") return json({
    error: "M\xE9todo no permitido"
  }, 405);
  try {
    const b = await req.json().catch(() => ({}));
    if (b.accion === "nube") return json({
      url: SUPABASE_URL,
      key: Deno.env.get("SUPABASE_ANON_KEY") || ""
    });
    const id = String(b.install_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return json({
      error: "Instalaci\xF3n inv\xE1lida"
    }, 400);
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const base = {
      install_id: id,
      plataforma: clip(b.plataforma, 20),
      version: clip(b.version, 20),
      prueba_desde: date(b.prueba_desde),
      estado: clip(b.estado, 20),
      plan: clip(b.plan, 20),
      licencia_tipo: clip(b.licencia_tipo, 20),
      licencia_vence: date(b.licencia_vence),
      licencia_ref: clip(b.licencia_ref, 40),
      empresa: clip(b.empresa, 100),
      ultima_vez: now
    };
    const prev = await rest(`pruebas?install_id=eq.${id}&select=install_id,ultima_vez,dias_usado`);
    const row = {
      ...base
    };
    if (b.accion === "registrar") {
      Object.assign(row, {
        nombre: clip(b.nombre, 80),
        negocio: clip(b.negocio, 100),
        email: clip(b.email, 120),
        telefono: clip(b.telefono, 30),
        pueblo: clip(b.pueblo, 60),
        origen: clip(b.origen, 20),
        registrado_at: now
      });
    }
    if (prev?.length) {
      const nuevoDia = String(prev[0].ultima_vez || "").slice(0, 10) !== now.slice(0, 10);
      if (nuevoDia) row.dias_usado = (Number(prev[0].dias_usado) || 1) + 1;
      await rest(`pruebas?install_id=eq.${id}`, {
        method: "PATCH",
        headers: {
          Prefer: "return=minimal"
        },
        body: JSON.stringify(row)
      });
    } else {
      await rest("pruebas", {
        method: "POST",
        headers: {
          Prefer: "return=minimal"
        },
        body: JSON.stringify(row)
      });
    }
    return json({
      ok: true
    });
  } catch (e) {
    return json({
      error: e.message
    }, 500);
  }
});
