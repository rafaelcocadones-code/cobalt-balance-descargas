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

// supabase/functions/comprar/index.ts
var PP = Deno.env.get("PAYPAL_ENV") === "sandbox" ? "https://api-m.sandbox.paypal.com" : "https://api-m.paypal.com";
var CLIENT = Deno.env.get("PAYPAL_CLIENT_ID") || "";
var SECRET = Deno.env.get("PAYPAL_SECRET") || "";
var ADMINS = (Deno.env.get("ADMIN_EMAILS") || "admin@cobaltbalance.com,cobaltbalance@outlook.com").split(",").map((s) => s.trim().toLowerCase());
var LABEL = {
  basico: "B\xE1sico",
  negocio: "Negocio",
  pro: "Pro",
  empresa: "Empresa"
};
var PRICES = {
  mensual: {
    basico: "29.90",
    negocio: "59.90",
    pro: "89.90",
    empresa: "179.90"
  },
  anual: {
    basico: "299.00",
    negocio: "599.00",
    pro: "899.00",
    empresa: "1799.00"
  },
  permanente: {
    basico: "749.00",
    negocio: "1499.00",
    pro: "2249.00",
    empresa: "4499.00"
  }
};
var clip = (v, n) => String(v ?? "").trim().slice(0, n);
var isUuid = (s) => typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s);
var addMonths = (d, m) => {
  const x = new Date(d);
  x.setUTCMonth(x.getUTCMonth() + m);
  return x.toISOString().slice(0, 10);
};
var b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
var unb64u = (t) => Uint8Array.from(atob(t.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
var LIC_PUB = {
  kty: "EC",
  x: "g1V5IvPikDaW06Oh5IpWrL5EpR8PgAJxRCcYr3-9Ous",
  y: "pl-tjnYTcU-3Z6dLSRPEYy_-F_DGzGMlZX2TvnCnfVc",
  crv: "P-256"
};
async function sign(d) {
  const priv = JSON.parse(Deno.env.get("LIC_PRIV") || "null");
  if (!priv?.d) throw new Error("Falta la llave de licencias en el servidor (LIC_PRIV).");
  const key = await crypto.subtle.importKey("jwk", priv, {
    name: "ECDSA",
    namedCurve: "P-256"
  }, false, [
    "sign"
  ]);
  const payload = new TextEncoder().encode(JSON.stringify(d));
  const sig = await crypto.subtle.sign({
    name: "ECDSA",
    hash: "SHA-256"
  }, key, payload);
  return "CB1." + b64u(payload) + "." + b64u(sig);
}
async function readKey(k) {
  const [v, p, sg] = String(k || "").replace(/\s+/g, "").split(".");
  if (v !== "CB1" || !p || !sg) return null;
  const pub = await crypto.subtle.importKey("jwk", LIC_PUB, {
    name: "ECDSA",
    namedCurve: "P-256"
  }, false, [
    "verify"
  ]);
  if (!await crypto.subtle.verify({
    name: "ECDSA",
    hash: "SHA-256"
  }, pub, unb64u(sg), unb64u(p))) return null;
  return JSON.parse(new TextDecoder().decode(unb64u(p)));
}
function makeRef() {
  const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", r = crypto.getRandomValues(new Uint8Array(10));
  return "CB-" + [
    ...r
  ].map((x) => a[x % a.length]).join("");
}
var tok = {
  v: "",
  exp: 0
};
async function pp(path, init = {}) {
  if (!CLIENT || !SECRET) throw new Error("PayPal no est\xE1 configurado en el servidor.");
  if (Date.now() > tok.exp) {
    const r2 = await fetch(`${PP}/v1/oauth2/token`, {
      method: "POST",
      headers: {
        Authorization: "Basic " + btoa(`${CLIENT}:${SECRET}`),
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: "grant_type=client_credentials"
    });
    const t = await r2.json();
    if (!r2.ok) throw new Error("PayPal rechaz\xF3 las credenciales del servidor.");
    tok = {
      v: t.access_token,
      exp: Date.now() + (t.expires_in - 120) * 1e3
    };
  }
  const r = await fetch(PP + path, {
    ...init,
    headers: {
      Authorization: `Bearer ${tok.v}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
      ...init.headers || {}
    }
  });
  const txt = await r.text();
  const body = txt ? JSON.parse(txt) : {};
  if (!r.ok) throw new Error(body?.details?.[0]?.description || body?.message || `PayPal ${r.status}`);
  return body;
}
async function cfg(clave) {
  const r = await rest(`config?clave=eq.${clave}&select=valor`);
  return r?.[0]?.valor ?? null;
}
async function venta(id) {
  const r = await rest(`ventas?id=eq.${id}&select=*`);
  return r?.[0] || null;
}
async function patchVenta(id, data) {
  await rest(`ventas?id=eq.${id}`, {
    method: "PATCH",
    headers: {
      Prefer: "return=minimal"
    },
    body: JSON.stringify(data)
  });
}
async function licenciaPara(v, vence) {
  const d = {
    n: String(v.negocio).slice(0, 40),
    p: v.paquete,
    t: v.tipo,
    i: v.licencia_ref,
    c: (/* @__PURE__ */ new Date()).toISOString().slice(0, 10)
  };
  if (v.tipo === "permanente") d.up = addMonths(/* @__PURE__ */ new Date(), 12);
  else d.e = vence;
  return await sign(d);
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", {
    headers: cors
  });
  if (req.method !== "POST") return json({
    error: "M\xE9todo no permitido"
  }, 405);
  try {
    const b = await req.json().catch(() => ({}));
    switch (b.accion) {
      case "config": {
        return json({
          client_id: CLIENT,
          planes: await cfg("paypal_planes") || {},
          precios: PRICES,
          sandbox: PP.includes("sandbox")
        });
      }
      case "preparar": {
        const paquete = String(b.paquete), tipo = String(b.tipo);
        if (!LABEL[paquete] || !PRICES[tipo]) return json({
          error: "Paquete no v\xE1lido"
        }, 400);
        const negocio = clip(b.negocio, 60), email = clip(b.email, 120).toLowerCase();
        if (negocio.length < 2 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({
          error: "Escribe el nombre del negocio y un email v\xE1lido."
        }, 400);
        let plan = null;
        if (tipo === "mensual") {
          plan = (await cfg("paypal_planes") || {})[paquete];
          if (!plan) return json({
            error: "El pago mensual todav\xEDa no est\xE1 disponible. Escoge anual o escr\xEDbenos."
          }, 400);
        }
        const inst = isUuid(b.install_id) ? String(b.install_id) : null;
        const row = await rest("ventas", {
          method: "POST",
          headers: {
            Prefer: "return=representation"
          },
          body: JSON.stringify([
            {
              paquete,
              tipo,
              monto: PRICES[tipo][paquete],
              negocio,
              email,
              telefono: clip(b.telefono, 30) || null,
              licencia_ref: makeRef(),
              install_id: inst
            }
          ])
        });
        return json({
          venta_id: row[0].id,
          plan_id: plan
        });
      }
      case "crear_orden": {
        const v = isUuid(b.venta_id) ? await venta(b.venta_id) : null;
        if (!v || v.estado !== "pendiente" || v.tipo === "mensual") return json({
          error: "Compra no v\xE1lida"
        }, 400);
        const o = await pp("/v2/checkout/orders", {
          method: "POST",
          body: JSON.stringify({
            intent: "CAPTURE",
            purchase_units: [
              {
                reference_id: v.id,
                custom_id: v.id,
                description: `Cobalt Balance ${LABEL[v.paquete]} \xB7 licencia ${v.tipo}`.slice(0, 127),
                amount: {
                  currency_code: "USD",
                  value: String(Number(v.monto).toFixed(2))
                }
              }
            ],
            application_context: {
              brand_name: "Cobalt Balance",
              shipping_preference: "NO_SHIPPING",
              user_action: "PAY_NOW"
            }
          })
        });
        await patchVenta(v.id, {
          paypal_order: o.id
        });
        return json({
          order_id: o.id
        });
      }
      case "capturar": {
        const v = isUuid(b.venta_id) ? await venta(b.venta_id) : null;
        if (!v || !v.paypal_order || v.paypal_order !== b.order_id) return json({
          error: "Compra no v\xE1lida"
        }, 400);
        if (v.estado === "pagada" && v.licencia_key) return json({
          key: v.licencia_key,
          ref: v.licencia_ref,
          vence: v.licencia_vence,
          tipo: v.tipo,
          paquete: v.paquete
        });
        let o = await pp(`/v2/checkout/orders/${v.paypal_order}`);
        if (o.status !== "COMPLETED") o = await pp(`/v2/checkout/orders/${v.paypal_order}/capture`, {
          method: "POST",
          body: "{}"
        });
        const cap = o.purchase_units?.[0]?.payments?.captures?.[0];
        if (o.status !== "COMPLETED" || !cap || cap.status !== "COMPLETED" || Number(cap.amount?.value) < Number(v.monto) || cap.amount?.currency_code !== "USD") return json({
          error: "PayPal no confirm\xF3 el pago. No se te cobr\xF3 o se devolver\xE1; escr\xEDbenos si ves el cargo."
        }, 402);
        const vence = v.tipo === "anual" ? addMonths(/* @__PURE__ */ new Date(), 12) : null;
        const key = await licenciaPara(v, vence);
        await patchVenta(v.id, {
          estado: "pagada",
          licencia_key: key,
          licencia_vence: vence || addMonths(/* @__PURE__ */ new Date(), 12),
          pagado_at: (/* @__PURE__ */ new Date()).toISOString(),
          pagador: o.payer?.email_address || null
        });
        return json({
          key,
          ref: v.licencia_ref,
          vence,
          tipo: v.tipo,
          paquete: v.paquete
        });
      }
      case "activar_suscripcion": {
        const v = isUuid(b.venta_id) ? await venta(b.venta_id) : null;
        if (!v || v.tipo !== "mensual") return json({
          error: "Compra no v\xE1lida"
        }, 400);
        if (v.licencia_key && v.paypal_sub === b.subscription_id) return json({
          key: v.licencia_key,
          ref: v.licencia_ref,
          vence: v.licencia_vence,
          tipo: v.tipo,
          paquete: v.paquete
        });
        const s = await pp(`/v1/billing/subscriptions/${encodeURIComponent(String(b.subscription_id || ""))}`);
        const plan = (await cfg("paypal_planes") || {})[v.paquete];
        if (![
          "ACTIVE",
          "APPROVED"
        ].includes(s.status) || s.plan_id !== plan || s.custom_id && s.custom_id !== v.id) return json({
          error: "PayPal no confirm\xF3 la suscripci\xF3n."
        }, 402);
        const next = String(s.billing_info?.next_billing_time || "").slice(0, 10) || addMonths(/* @__PURE__ */ new Date(), 1);
        const key = await licenciaPara(v, next);
        await patchVenta(v.id, {
          estado: "activa",
          paypal_sub: s.id,
          licencia_key: key,
          licencia_vence: next,
          pagado_at: (/* @__PURE__ */ new Date()).toISOString(),
          pagador: s.subscriber?.email_address || null
        });
        return json({
          key,
          ref: v.licencia_ref,
          vence: next,
          tipo: v.tipo,
          paquete: v.paquete
        });
      }
      case "mi_licencia": {
        if (!isUuid(b.install_id)) return json({
          error: "Instalaci\xF3n inv\xE1lida"
        }, 400);
        const rows = await rest(`ventas?install_id=eq.${b.install_id}&estado=in.(pagada,activa)&licencia_key=not.is.null&select=licencia_key,paquete,tipo,licencia_vence&order=pagado_at.desc&limit=1`);
        const v = rows?.[0];
        return json(v ? {
          key: v.licencia_key,
          paquete: v.paquete,
          tipo: v.tipo,
          vence: v.licencia_vence
        } : {
          key: null
        });
      }
      case "renovar": {
        const d = await readKey(String(b.key || ""));
        if (!d || d.t !== "mensual" || !d.i) return json({
          error: "Licencia no v\xE1lida"
        }, 400);
        const rows = await rest(`ventas?licencia_ref=eq.${encodeURIComponent(d.i)}&select=*`);
        const v = rows?.[0];
        if (!v?.paypal_sub) return json({
          error: "No encontr\xE9 la suscripci\xF3n"
        }, 404);
        const s = await pp(`/v1/billing/subscriptions/${v.paypal_sub}`);
        if (s.status !== "ACTIVE") {
          if ([
            "CANCELLED",
            "EXPIRED",
            "SUSPENDED"
          ].includes(s.status)) await patchVenta(v.id, {
            estado: "cancelada"
          });
          return json({
            activa: false,
            estado: s.status
          });
        }
        const next = String(s.billing_info?.next_billing_time || "").slice(0, 10);
        if (!next || next <= String(d.e || "")) return json({
          activa: true,
          key: null
        });
        const key = await licenciaPara({
          ...v,
          negocio: d.n
        }, next);
        await patchVenta(v.id, {
          licencia_key: key,
          licencia_vence: next,
          renovado_at: (/* @__PURE__ */ new Date()).toISOString(),
          estado: "activa"
        });
        return json({
          activa: true,
          key,
          vence: next
        });
      }
      case "crear_planes": {
        const user = await authUser(req.headers.get("authorization"));
        if (!user?.email || !ADMINS.includes(user.email.toLowerCase())) return json({
          error: "Solo administradores"
        }, 403);
        const ya = await cfg("paypal_planes") || {};
        let prod = await cfg("paypal_producto");
        if (!prod) {
          const p = await pp("/v1/catalogs/products", {
            method: "POST",
            body: JSON.stringify({
              name: "Cobalt Balance",
              description: "Programa de contabilidad para Puerto Rico",
              type: "SERVICE",
              category: "SOFTWARE",
              home_url: "https://cobaltbalance.com"
            })
          });
          prod = p.id;
          await rest("config?on_conflict=clave", {
            method: "POST",
            headers: {
              Prefer: "resolution=merge-duplicates,return=minimal"
            },
            body: JSON.stringify([
              {
                clave: "paypal_producto",
                valor: prod
              }
            ])
          });
        }
        for (const paq of Object.keys(LABEL)) {
          if (ya[paq]) continue;
          const pl = await pp("/v1/billing/plans", {
            method: "POST",
            body: JSON.stringify({
              product_id: prod,
              name: `Cobalt Balance ${LABEL[paq]} mensual`,
              status: "ACTIVE",
              billing_cycles: [
                {
                  frequency: {
                    interval_unit: "MONTH",
                    interval_count: 1
                  },
                  tenure_type: "REGULAR",
                  sequence: 1,
                  total_cycles: 0,
                  pricing_scheme: {
                    fixed_price: {
                      value: PRICES.mensual[paq],
                      currency_code: "USD"
                    }
                  }
                }
              ],
              payment_preferences: {
                auto_bill_outstanding: true,
                setup_fee_failure_action: "CANCEL",
                payment_failure_threshold: 2
              }
            })
          });
          ya[paq] = pl.id;
        }
        await rest("config?on_conflict=clave", {
          method: "POST",
          headers: {
            Prefer: "resolution=merge-duplicates,return=minimal"
          },
          body: JSON.stringify([
            {
              clave: "paypal_planes",
              valor: ya
            }
          ])
        });
        return json({
          ok: true,
          producto: prod,
          planes: ya
        });
      }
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
