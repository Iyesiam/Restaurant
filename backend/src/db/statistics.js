import { env } from "../config/env.js";
import { pool } from "./pool.js";

// Statistics: orders over a chosen period, by branch and by way of ordering.
// "In the period" means placed in it. Sales count completed orders only (what
// was actually served, collected or delivered), delivery fees included. Days
// and hours are local time (LOCAL_UTC_OFFSET): the database keeps UTC.

const n = (v) => Number(v ?? 0);
const minutes = (v) => (v === null || v === undefined ? null : Math.round(Number(v)));
const OFFSET = () => env.localOffsetMinutes;
/** A UTC column read as local time, for grouping by day and hour. */
const local = (column) => `(${column} + INTERVAL ${OFFSET()} MINUTE)`;
const MAX_ORDERS = 2000;

export const MODES = ["dine_in", "pickup", "delivery"];
export const STATUSES = ["placed", "accepted", "preparing", "ready", "on_the_way", "completed", "cancelled"];

/** The UTC moments a local "YYYY-MM-DD"–"YYYY-MM-DD" period starts and ends. */
function bounds(from, to) {
  const start = new Date(Date.parse(`${from}T00:00:00Z`) - OFFSET() * 60_000);
  const end = new Date(Date.parse(`${to}T00:00:00Z`) + 86400_000 - OFFSET() * 60_000);
  return [start, end];
}

/** The WHERE for orders matching the filters (the period included), and its parameters. */
function filterSql({ from, to, branchId, mode }) {
  const [start, end] = bounds(from, to);
  const where = ["o.created_at >= ?", "o.created_at < ?"];
  const params = [start, end];
  if (branchId) {
    where.push("o.branch_id = ?");
    params.push(branchId);
  }
  if (mode) {
    where.push("o.mode = ?");
    params.push(mode);
  }
  return { where: where.join(" AND "), params };
}

const DONE = "o.status = 'completed'";
const minutesBetween = (a, b) => `TIMESTAMPDIFF(SECOND, ${a}, ${b}) / 60`;

/** Everything the statistics page, the Excel file and the PDF show. from/to: local "YYYY-MM-DD", inclusive. */
export async function buildStatistics(filters) {
  const { from, to } = filters;
  const f = filterSql(filters);

  const [[k]] = await pool.query(
    `SELECT COUNT(*) AS orders,
            SUM(${DONE}) AS completed,
            SUM(o.status = 'cancelled') AS cancelled,
            SUM(o.status NOT IN ('completed', 'cancelled')) AS stillOpen,
            SUM(CASE WHEN ${DONE} THEN o.total ELSE 0 END) AS sales,
            SUM(CASE WHEN ${DONE} THEN o.delivery_fee ELSE 0 END) AS deliveryFees,
            SUM(CASE WHEN ${DONE} AND o.payment_status = 'unpaid' THEN o.total ELSE 0 END) AS unpaidDone,
            SUM(o.payment_status = 'refunded') AS refunded,
            COUNT(DISTINCT CASE WHEN ${DONE} THEN COALESCE(CONCAT('u', o.customer_id), CONCAT('p', o.contact_phone)) END) AS customers,
            AVG(CASE WHEN o.accepted_at IS NOT NULL THEN ${minutesBetween("o.created_at", "o.accepted_at")} END) AS toAccept,
            AVG(CASE WHEN o.ready_at IS NOT NULL AND o.accepted_at IS NOT NULL AND o.scheduled_for IS NULL THEN ${minutesBetween("o.accepted_at", "o.ready_at")} END) AS toPrepare,
            AVG(CASE WHEN ${DONE} AND o.scheduled_for IS NULL THEN ${minutesBetween("o.created_at", "o.completed_at")} END) AS toComplete,
            SUM(o.ready_at IS NOT NULL AND o.estimated_ready_at IS NOT NULL) AS timed,
            SUM(o.ready_at IS NOT NULL AND o.estimated_ready_at IS NOT NULL AND o.ready_at <= o.estimated_ready_at + INTERVAL 2 MINUTE) AS onTime
     FROM orders o WHERE ${f.where}`,
    f.params,
  );
  const [[items]] = await pool.query(
    `SELECT COALESCE(SUM(oi.quantity), 0) AS dishes FROM order_items oi INNER JOIN orders o ON o.id = oi.order_id WHERE ${f.where} AND ${DONE}`,
    f.params,
  );

  // per local day
  const [days] = await pool.query(
    `SELECT DATE_FORMAT(${local("o.created_at")}, '%Y-%m-%d') AS day, COUNT(*) AS orders,
            SUM(${DONE}) AS completed, SUM(CASE WHEN ${DONE} THEN o.total ELSE 0 END) AS sales
     FROM orders o WHERE ${f.where} GROUP BY day`,
    f.params,
  );
  const byDayMap = new Map(days.map((d) => [d.day, d]));
  const byDay = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    const day = d.toISOString().slice(0, 10);
    const row = byDayMap.get(day);
    byDay.push({ day, orders: n(row?.orders), completed: n(row?.completed), sales: n(row?.sales) });
  }

  // when customers order: weekday (Monday first) × local hour, cancelled ones left out
  const [cells] = await pool.query(
    `SELECT WEEKDAY(${local("o.created_at")}) AS weekday, HOUR(${local("o.created_at")}) AS hour, COUNT(*) AS orders
     FROM orders o WHERE ${f.where} AND o.status <> 'cancelled' GROUP BY weekday, hour`,
    f.params,
  );
  const byWeekHour = Array.from({ length: 7 }, () => Array(24).fill(0));
  for (const c of cells) byWeekHour[n(c.weekday)][n(c.hour)] = n(c.orders);

  const [modes] = await pool.query(
    `SELECT o.mode, COUNT(*) AS orders, SUM(${DONE}) AS completed, SUM(o.status = 'cancelled') AS cancelled, SUM(CASE WHEN ${DONE} THEN o.total ELSE 0 END) AS sales
     FROM orders o WHERE ${f.where} GROUP BY o.mode`,
    f.params,
  );
  const modeRow = new Map(modes.map((m) => [m.mode, m]));

  const [branches] = await pool.query(
    `SELECT b.id, b.name, COUNT(*) AS orders, SUM(${DONE}) AS completed, SUM(o.status = 'cancelled') AS cancelled,
            SUM(CASE WHEN ${DONE} THEN o.total ELSE 0 END) AS sales,
            AVG(CASE WHEN o.ready_at IS NOT NULL AND o.accepted_at IS NOT NULL AND o.scheduled_for IS NULL THEN ${minutesBetween("o.accepted_at", "o.ready_at")} END) AS toPrepare
     FROM orders o INNER JOIN branches b ON b.id = o.branch_id
     WHERE ${f.where} GROUP BY b.id, b.name ORDER BY sales DESC, orders DESC, b.name`,
    f.params,
  );

  // what sold: completed orders' lines, by dish (as named when ordered) and by today's category
  const [dishes] = await pool.query(
    `SELECT oi.dish_id AS dishId, oi.name, SUM(oi.quantity) AS quantity, SUM(oi.line_total) AS sales, COUNT(DISTINCT o.id) AS orders
     FROM order_items oi INNER JOIN orders o ON o.id = oi.order_id
     WHERE ${f.where} AND ${DONE} GROUP BY oi.dish_id, oi.name ORDER BY quantity DESC, sales DESC, oi.name LIMIT 20`,
    f.params,
  );
  const [categories] = await pool.query(
    `SELECT c.id, COALESCE(c.name, 'Dishes no longer on the menu') AS name, c.icon, SUM(oi.quantity) AS quantity, SUM(oi.line_total) AS sales
     FROM order_items oi INNER JOIN orders o ON o.id = oi.order_id
     LEFT JOIN dishes d ON d.id = oi.dish_id LEFT JOIN menu_categories c ON c.id = d.category_id
     WHERE ${f.where} AND ${DONE} GROUP BY c.id, c.name, c.icon ORDER BY sales DESC, name`,
    f.params,
  );

  const [statuses] = await pool.query(`SELECT o.status, COUNT(*) AS orders FROM orders o WHERE ${f.where} GROUP BY o.status`, f.params);
  const statusCount = new Map(statuses.map((s) => [s.status, n(s.orders)]));

  const [reasons] = await pool.query(
    `SELECT COALESCE(NULLIF(TRIM(o.cancel_reason), ''), 'No reason given') AS reason, COUNT(*) AS orders
     FROM orders o WHERE ${f.where} AND o.status = 'cancelled' GROUP BY reason ORDER BY orders DESC, reason LIMIT 8`,
    f.params,
  );

  const [rows] = await pool.query(
    `SELECT o.id, o.reference, b.name AS branchName, o.mode, o.status, o.contact_name AS customerName, o.contact_phone AS customerPhone,
            (SELECT COALESCE(SUM(oi.quantity), 0) FROM order_items oi WHERE oi.order_id = o.id) AS dishes,
            o.subtotal, o.delivery_fee AS deliveryFee, o.total, o.payment_method AS paymentMethod, o.payment_status AS paymentStatus,
            o.created_at AS createdAt, o.accepted_at AS acceptedAt, o.ready_at AS readyAt, o.completed_at AS completedAt,
            o.cancelled_at AS cancelledAt, o.cancel_reason AS cancelReason
     FROM orders o INNER JOIN branches b ON b.id = o.branch_id
     WHERE ${f.where} ORDER BY o.created_at DESC, o.id DESC LIMIT ${MAX_ORDERS}`,
    f.params,
  );

  const total = n(k.orders);
  const completed = n(k.completed);
  const sales = n(k.sales);
  return {
    period: { from, to, days: byDay.length, utcOffsetMinutes: OFFSET() },
    kpis: {
      orders: total,
      completed,
      cancelled: n(k.cancelled),
      cancelledPercent: total ? Math.round((n(k.cancelled) / total) * 100) : null,
      stillOpen: n(k.stillOpen),
      sales,
      averageOrder: completed ? Math.round(sales / completed) : null,
      deliveryFees: n(k.deliveryFees),
      unpaidDone: n(k.unpaidDone),
      refunded: n(k.refunded),
      dishesSold: n(items.dishes),
      customers: n(k.customers),
      toAcceptMinutes: minutes(k.toAccept),
      toPrepareMinutes: minutes(k.toPrepare),
      toCompleteMinutes: minutes(k.toComplete),
      // share of orders ready by the time the customer was told, or null when none were timed
      onTimePercent: n(k.timed) ? Math.round((n(k.onTime) / n(k.timed)) * 100) : null,
    },
    byDay,
    byWeekHour,
    byMode: MODES.map((mode) => {
      const m = modeRow.get(mode);
      return { mode, orders: n(m?.orders), completed: n(m?.completed), cancelled: n(m?.cancelled), sales: n(m?.sales) };
    }),
    byBranch: branches.map((b) => ({ id: b.id, name: b.name, orders: n(b.orders), completed: n(b.completed), cancelled: n(b.cancelled), sales: n(b.sales), toPrepareMinutes: minutes(b.toPrepare) })),
    byCategory: categories.map((c) => ({ id: c.id, name: c.name, icon: c.icon, quantity: n(c.quantity), sales: n(c.sales) })),
    topDishes: dishes.map((d) => ({ dishId: d.dishId, name: d.name, quantity: n(d.quantity), sales: n(d.sales), orders: n(d.orders) })),
    byStatus: STATUSES.map((status) => ({ status, orders: statusCount.get(status) ?? 0 })),
    cancelReasons: reasons.map((r) => ({ reason: r.reason, orders: n(r.orders) })),
    orders: rows.map((r) => ({ ...r, dishes: n(r.dishes) })),
    truncated: rows.length === MAX_ORDERS && total > MAX_ORDERS,
  };
}
