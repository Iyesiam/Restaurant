import { pool } from "../db/pool.js";

// The audit log: every successful change (POST, PUT, PATCH, DELETE) made
// through the staff API is recorded once the response has gone out, with who
// made it, what it was, which record, and the request details (passwords and
// tokens removed). Being automatic, new staff features are logged without
// anyone remembering to. Reading is GET /admin/audit (view_audit_logs).

const CHANGES = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const SECRET = /password|token|secret/i;
const MAX_DETAILS = 4000;

// What each change means, by method and route (ids written as :id). Anything
// not listed is still logged, under its method and route.
const ACTIONS = {
  "POST /admin/users": "Created an account",
  "PUT /admin/users/:id": "Edited an account",
  "PUT /admin/users/:id/activate": "Activated an account",
  "PUT /admin/users/:id/suspend": "Deactivated an account",
  "DELETE /admin/users/:id": "Deleted an account",
  "PUT /admin/users/:id/restore": "Restored an account",
  "POST /admin/roles": "Created a role",
  "PUT /admin/roles/:id": "Edited a role",
  "PUT /admin/roles/:id/permissions": "Changed a role's permissions",
  "PUT /admin/roles/:id/activate": "Activated a role",
  "PUT /admin/roles/:id/deactivate": "Deactivated a role",
  "DELETE /admin/roles/:id": "Deleted a role",
  "PUT /admin/roles/:id/restore": "Restored a role",
  "POST /admin/branches": "Created a branch",
  "PUT /admin/branches/:id": "Edited a branch",
  "PUT /admin/branches/:id/activate": "Opened a branch for orders",
  "PUT /admin/branches/:id/deactivate": "Closed a branch for orders",
  "DELETE /admin/branches/:id": "Deleted a branch",
  "PUT /admin/branches/:id/restore": "Restored a branch",
  "PUT /admin/branches/:id/pause": "Paused or resumed a branch's orders",
  "POST /admin/branches/:id/tables": "Added tables to a branch",
  "PUT /admin/branches/:id/tables/:id": "Edited a table",
  "PUT /admin/branches/:id/tables/:id/new-qr": "Gave a table a new QR code",
  "DELETE /admin/branches/:id/tables/:id": "Deleted a table",
  "POST /admin/menu/categories": "Created a menu category",
  "PUT /admin/menu/categories/:id": "Edited a menu category",
  "PUT /admin/menu/categories/:id/activate": "Put a category back on the menu",
  "PUT /admin/menu/categories/:id/deactivate": "Took a category off the menu",
  "DELETE /admin/menu/categories/:id": "Deleted a menu category",
  "PUT /admin/menu/categories/:id/restore": "Restored a menu category",
  "POST /admin/menu/dishes": "Created a dish",
  "PUT /admin/menu/dishes/:id": "Edited a dish",
  "PUT /admin/menu/dishes/:id/activate": "Put a dish back on the menu",
  "PUT /admin/menu/dishes/:id/deactivate": "Took a dish off the menu",
  "DELETE /admin/menu/dishes/:id": "Deleted a dish",
  "PUT /admin/menu/dishes/:id/restore": "Restored a dish",
  "PUT /admin/menu/branches/:id/dishes/:id": "Changed a dish at a branch (sold out, listed or price)",
  "PUT /admin/orders/:id/status": "Moved an order along (or cancelled it)",
  "PUT /admin/orders/:id/payment": "Marked an order's payment",
  "PUT /admin/orders/:id/rider": "Chose an order's rider",
  "POST /admin/orders/:id/updates": "Added a note or message on an order",
  "PUT /admin/exchange-rates/:id": "Set an exchange rate",
  "DELETE /admin/exchange-rates/:id": "Removed an exchange rate",
};

/** Removes secrets, and keeps the details short. */
function clean(body) {
  if (!body || typeof body !== "object") return null;
  const out = {};
  for (const [key, value] of Object.entries(body)) out[key] = SECRET.test(key) ? "(hidden)" : value;
  const json = JSON.stringify(out);
  return json === "{}" ? null : json.length > MAX_DETAILS ? JSON.stringify({ truncated: json.slice(0, MAX_DETAILS) }) : json;
}

/** "/admin/orders/12/updates" → route "/admin/orders/:id/updates", target orders #12 */
function describe(method, url) {
  const parts = url.split("?")[0].split("/").filter(Boolean);
  const route = "/" + parts.map((p) => (/^\d+$/.test(p) ? ":id" : p)).join("/");
  const firstId = parts.findIndex((p) => /^\d+$/.test(p));
  const resource = firstId > 0 ? parts[firstId - 1] : parts[parts.length - 1];
  return {
    route,
    action: ACTIONS[`${method} ${route}`] ?? `${method} ${route}`,
    targetType: resource ?? null,
    targetId: firstId > 0 ? Number(parts[firstId]) : null,
  };
}

export function auditTrail(req, res, next) {
  if (!CHANGES.has(req.method)) return next();
  res.on("finish", () => {
    if (res.statusCode >= 400 || !req.user) return;
    const { route, action, targetType, targetId } = describe(req.method, req.originalUrl);
    pool
      .execute(
        "INSERT INTO audit_log (actor_id, method, route, action, target_type, target_id, details, ip_address) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [req.user.id, req.method, route, action, targetType, targetId, clean(req.body), req.ip ?? null],
      )
      // a failed log line must never fail the change itself
      .catch((err) => console.error("audit:", err.message));
  });
  next();
}
