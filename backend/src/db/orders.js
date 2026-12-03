import crypto from "node:crypto";
import { env } from "../config/env.js";
import { pool, pagedQuery } from "./pool.js";

export const MODES = ["dine_in", "pickup", "delivery"];
export const STATUSES = ["placed", "accepted", "preparing", "ready", "on_the_way", "completed", "cancelled"];
export const FINISHED = ["completed", "cancelled"];
export const PAYMENT_STATUSES = ["unpaid", "paid", "refunded"];

/** The steps an order goes through, by how it is served. */
export const FLOW = {
  dine_in: ["placed", "accepted", "preparing", "ready", "completed"],
  pickup: ["placed", "accepted", "preparing", "ready", "completed"],
  delivery: ["placed", "accepted", "preparing", "ready", "on_the_way", "completed"],
};

// SV + 6 characters without look-alikes (no 0/O, 1/I/L)
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const REFERENCE_RE = /^SV[A-HJ-NP-Z2-9]{6}$/;
export function newReference() {
  const bytes = crypto.randomBytes(6);
  return `SV${[...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join("")}`;
}
/** A new private link secret: 24 random bytes, 32 characters. */
export const newVisitorKey = () => crypto.randomBytes(24).toString("base64url");

const ORDER_SELECT = `
  SELECT o.id, o.reference, o.branch_id AS branchId, b.name AS branchName, b.slug AS branchSlug, b.phone AS branchPhone, b.address AS branchAddress,
         o.mode, o.table_id AS tableId, t.label AS tableLabel,
         o.customer_id AS customerId, COALESCE(cu.full_name, o.contact_name) AS customerName, COALESCE(o.contact_phone, cu.phone) AS customerPhone,
         o.delivery_address AS deliveryAddress, o.delivery_latitude AS deliveryLatitude, o.delivery_longitude AS deliveryLongitude,
         o.note, o.scheduled_for AS scheduledFor, o.status, o.subtotal, o.delivery_fee AS deliveryFee, o.total,
         o.payment_method AS paymentMethod, o.payment_status AS paymentStatus, o.paid_at AS paidAt, pb.full_name AS paidByName,
         o.rider_id AS riderId, rd.full_name AS riderName, rd.phone AS riderPhone,
         o.estimated_ready_at AS estimatedReadyAt, o.accepted_at AS acceptedAt, o.ready_at AS readyAt, o.completed_at AS completedAt,
         o.cancelled_at AS cancelledAt, o.cancel_reason AS cancelReason, lu.full_name AS lastUpdateByName,
         o.created_at AS createdAt, o.updated_at AS updatedAt`;
const ORDER_FROM = `
  FROM orders o
  INNER JOIN branches b ON b.id = o.branch_id
  LEFT JOIN branch_tables t ON t.id = o.table_id
  LEFT JOIN users cu ON cu.id = o.customer_id
  LEFT JOIN users pb ON pb.id = o.paid_by
  LEFT JOIN users rd ON rd.id = o.rider_id
  LEFT JOIN users lu ON lu.id = o.last_update_by`;

const toOrder = (row) =>
  row
    ? {
        ...row,
        deliveryLatitude: row.deliveryLatitude === null ? null : Number(row.deliveryLatitude),
        deliveryLongitude: row.deliveryLongitude === null ? null : Number(row.deliveryLongitude),
      }
    : null;

/** Adds items: [{ name, optionsText, unitPrice, quantity, lineTotal, note }] to each order, in one query. */
export async function withItems(orders, db = pool) {
  if (!orders.length) return orders;
  const [rows] = await db.query(
    `SELECT id, order_id AS orderId, dish_id AS dishId, name, options_text AS optionsText, unit_price AS unitPrice, quantity, line_total AS lineTotal, note
     FROM order_items WHERE order_id IN (?) ORDER BY id`,
    [orders.map((o) => o.id)],
  );
  const by = new Map(orders.map((o) => [o.id, []]));
  for (const { orderId, ...item } of rows) by.get(orderId).push(item);
  return orders.map((o) => ({ ...o, items: by.get(o.id) }));
}

export async function findOrder(id, db = pool) {
  const [rows] = await db.execute(`${ORDER_SELECT} ${ORDER_FROM} WHERE o.id = ?`, [id]);
  const order = toOrder(rows[0]);
  return order ? (await withItems([order], db))[0] : null;
}

export async function findOrderByKey(key) {
  if (!/^[\w-]{32}$/.test(String(key))) return null;
  const [rows] = await pool.execute("SELECT id FROM orders WHERE visitor_key = ?", [key]);
  return rows[0] ? findOrder(rows[0].id) : null;
}

/** The private link's key for a reference and the phone given with it, or null. */
export async function findKeyByPhone(reference, phone) {
  const [rows] = await pool.execute(
    "SELECT o.visitor_key AS visitorKey FROM orders o LEFT JOIN users u ON u.id = o.customer_id WHERE o.reference = ? AND COALESCE(o.contact_phone, u.phone) = ?",
    [reference, phone],
  );
  return rows[0]?.visitorKey ?? null;
}

/** Inserts an order with its lines; returns { id, reference, key }. Call inside a transaction. */
export async function insertOrder(db, o, lines) {
  for (let attempt = 0; ; attempt++) {
    const reference = newReference();
    const key = newVisitorKey();
    try {
      const [r] = await db.execute(
        `INSERT INTO orders (reference, visitor_key, branch_id, mode, table_id, customer_id, contact_name, contact_phone,
           delivery_address, delivery_latitude, delivery_longitude, note, scheduled_for, subtotal, delivery_fee, total, payment_method)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          reference, key, o.branchId, o.mode, o.tableId, o.customerId, o.contactName, o.contactPhone,
          o.deliveryAddress, o.deliveryLatitude, o.deliveryLongitude, o.note, o.scheduledFor, o.subtotal, o.deliveryFee, o.total, o.paymentMethod,
        ],
      );
      for (const l of lines) {
        await db.execute(
          "INSERT INTO order_items (order_id, dish_id, name, options_text, unit_price, quantity, line_total, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
          [r.insertId, l.dishId, l.name, l.optionsText, l.unitPrice, l.quantity, l.lineTotal, l.note],
        );
      }
      return { id: r.insertId, reference, key };
    } catch (err) {
      // a reference that already exists: draw another (rare)
      if (err.code === "ER_DUP_ENTRY" && attempt < 5) continue;
      throw err;
    }
  }
}

export async function lockOrder(db, id) {
  const [[row]] = await db.execute("SELECT id, status, mode, payment_status AS paymentStatus FROM orders WHERE id = ? FOR UPDATE", [id]);
  return row ?? null;
}

/** Moves an order to a status, stamping the moments it reached. */
export async function setStatus(db, order, status, { userId = null, prepMinutes = 20, reason = null } = {}) {
  const sets = ["status = ?", "last_update_by = ?"];
  const params = [status, userId];
  const reached = (s) => FLOW[order.mode].indexOf(status) >= FLOW[order.mode].indexOf(s);
  if (status !== "cancelled") {
    if (reached("accepted")) {
      sets.push("accepted_at = COALESCE(accepted_at, UTC_TIMESTAMP())");
      // the customer's estimate: from acceptance, or the time they asked for
      sets.push("estimated_ready_at = COALESCE(estimated_ready_at, GREATEST(UTC_TIMESTAMP() + INTERVAL ? MINUTE, COALESCE(scheduled_for, UTC_TIMESTAMP())))");
      params.push(prepMinutes);
    }
    if (reached("ready")) sets.push("ready_at = COALESCE(ready_at, UTC_TIMESTAMP())");
    if (status === "completed") sets.push("completed_at = UTC_TIMESTAMP()");
  } else {
    sets.push("cancelled_at = UTC_TIMESTAMP()", "cancel_reason = ?");
    params.push(reason);
  }
  await db.execute(`UPDATE orders SET ${sets.join(", ")} WHERE id = ?`, [...params, order.id]);
}

export async function setPayment(db, id, status, userId) {
  await db.execute(
    "UPDATE orders SET payment_status = ?, paid_at = IF(? = 'paid', UTC_TIMESTAMP(), paid_at), paid_by = IF(? = 'paid', ?, paid_by), last_update_by = ? WHERE id = ?",
    [status, status, status, userId, userId, id],
  );
}

export const setRider = (db, id, riderId, userId) => db.execute("UPDATE orders SET rider_id = ?, last_update_by = ? WHERE id = ?", [riderId, userId, id]);

export async function addUpdate(db, orderId, { authorId = null, fromStatus = null, toStatus = null, comment, internal = false, fromCustomer = false }) {
  const [r] = await db.execute(
    "INSERT INTO order_updates (order_id, author_id, from_status, to_status, comment, internal, from_customer) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [orderId, authorId, fromStatus, toStatus, comment, internal ? 1 : 0, fromCustomer ? 1 : 0],
  );
  return r.insertId;
}

/** An order's updates, oldest first. `publicOnly`: what the customer may see. */
export async function orderUpdates(orderId, { publicOnly = false } = {}) {
  const [rows] = await pool.execute(
    `SELECT ou.id, ou.author_id AS authorId, u.full_name AS authorName, ou.from_status AS fromStatus, ou.to_status AS toStatus,
            ou.comment, ou.internal, ou.from_customer AS fromCustomer, ou.created_at AS createdAt
     FROM order_updates ou LEFT JOIN users u ON u.id = ou.author_id
     WHERE ou.order_id = ? ${publicOnly ? "AND ou.internal = 0" : ""} ORDER BY ou.id`,
    [orderId],
  );
  return rows.map((r) => ({ ...r, internal: !!r.internal, fromCustomer: !!r.fromCustomer }));
}

// ── Lists ──────────────────────────────────────────────

/** The local day's start, as a UTC moment: "today" in the board's counts. */
function localDayStart(now = new Date()) {
  const offset = env.localOffsetMinutes * 60_000;
  const local = new Date(now.getTime() + offset);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - offset);
}

function filters({ branchId, status, mode, customerId, riderId, search, since }) {
  const where = [];
  const params = [];
  const add = (sql, ...values) => {
    where.push(sql);
    params.push(...values);
  };
  if (branchId) add("o.branch_id = ?", branchId);
  if (status === "active") where.push("o.status NOT IN ('completed', 'cancelled')");
  else if (status === "today") add("o.created_at >= ?", localDayStart());
  else if (status) add("o.status = ?", status);
  if (mode) add("o.mode = ?", mode);
  if (customerId) add("o.customer_id = ?", customerId);
  if (riderId) add("o.rider_id = ?", riderId);
  if (since) add("o.created_at >= ?", since);
  if (search) {
    const like = `%${search}%`;
    add("(o.reference LIKE ? OR COALESCE(cu.full_name, o.contact_name) LIKE ? OR o.contact_phone LIKE ? OR t.label LIKE ?)", like, like, like, like);
  }
  return { where, params };
}

const SORT = {
  // what the kitchen does next: the oldest waiting first; finished ones last
  board: "FIELD(o.status, 'placed', 'accepted', 'preparing', 'ready', 'on_the_way', 'completed', 'cancelled'), COALESCE(o.scheduled_for, o.created_at) ASC",
  newest: "o.created_at DESC",
  oldest: "o.created_at ASC",
  total: "o.total DESC",
};

export async function listOrders({ sort = "board", page = 1, limit = 50, ...criteria }) {
  const { where, params } = filters(criteria);
  const result = await pagedQuery({ select: ORDER_SELECT, from: ORDER_FROM, where, params, orderSql: `${SORT[sort] ?? SORT.board}, o.id DESC`, page, limit });
  return { orders: await withItems(result.rows.map(toOrder)), total: result.total, page, limit, pages: result.pages };
}

/** The board's counts for a branch (or every branch): waiting, in the kitchen, ready, out, and today's figures. */
export async function orderSummary({ branchId = null } = {}) {
  const where = branchId ? "WHERE o.branch_id = ?" : "";
  const today = localDayStart();
  const [[row]] = await pool.query(
    `SELECT COALESCE(SUM(o.status = 'placed'), 0) AS placed,
            COALESCE(SUM(o.status IN ('accepted', 'preparing')), 0) AS inKitchen,
            COALESCE(SUM(o.status = 'ready'), 0) AS ready,
            COALESCE(SUM(o.status = 'on_the_way'), 0) AS onTheWay,
            COALESCE(SUM(o.created_at >= ?), 0) AS today,
            COALESCE(SUM(o.created_at >= ? AND o.status = 'completed'), 0) AS completedToday,
            COALESCE(SUM(CASE WHEN o.created_at >= ? AND o.payment_status = 'paid' THEN o.total END), 0) AS takenToday,
            COALESCE(SUM(o.status NOT IN ('completed', 'cancelled') AND o.payment_status = 'unpaid'), 0) AS unpaidOpen
     FROM orders o ${where}`,
    [today, today, today, ...(branchId ? [branchId] : [])],
  );
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, Number(v)]));
}

/** A signed-in customer's orders, newest first, each with its link's key. */
export async function ordersOf(customerId) {
  const [rows] = await pool.execute(
    `SELECT o.id, o.reference, o.visitor_key AS visitorKey, o.mode, o.status, o.total, b.name AS branchName, o.created_at AS createdAt,
            (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id) AS lineCount
     FROM orders o INNER JOIN branches b ON b.id = o.branch_id WHERE o.customer_id = ? ORDER BY o.created_at DESC, o.id DESC LIMIT 200`,
    [customerId],
  );
  return rows.map((r) => ({ ...r, lineCount: Number(r.lineCount) }));
}

/** For each of these users: how many orders they placed and what they spent (completed ones). */
export async function orderCountsFor(userIds) {
  if (!userIds.length) return new Map();
  const [rows] = await pool.query(
    `SELECT customer_id AS id, COUNT(*) AS total, SUM(status NOT IN ('completed', 'cancelled')) AS open, COALESCE(SUM(CASE WHEN status = 'completed' THEN total END), 0) AS spent
     FROM orders WHERE customer_id IN (?) GROUP BY customer_id`,
    [userIds],
  );
  return new Map(rows.map((r) => [r.id, { total: Number(r.total), open: Number(r.open), spent: Number(r.spent) }]));
}
