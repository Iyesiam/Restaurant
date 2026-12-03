import crypto from "node:crypto";
import { pool, pagedQuery, placeholders } from "./pool.js";
import { photoUrl } from "../services/uploads.js";

// Branches: where the food is made and served, each with its opening hours,
// its tables (each with a QR code) and its own delivery area.

const SELECT = `
  SELECT b.id, b.name, b.slug, b.address, b.phone, b.latitude, b.longitude,
         b.dine_in AS dineIn, b.pickup, b.delivery, b.delivery_radius_km AS deliveryRadiusKm,
         b.delivery_fee AS deliveryFee, b.delivery_min_order AS deliveryMinOrder, b.prep_minutes AS prepMinutes,
         b.photo_id AS photoId, ph.public_key AS photoKey, b.is_active AS isActive, b.paused_until AS pausedUntil,
         b.created_at AS createdAt, b.updated_at AS updatedAt, b.deleted_at AS deletedAt,
         (SELECT COUNT(*) FROM branch_tables t WHERE t.branch_id = b.id AND t.deleted_at IS NULL) AS tableCount,
         (SELECT COUNT(*) FROM users u WHERE u.branch_id = b.id AND u.deleted_at IS NULL) AS staffCount,
         (SELECT COUNT(*) FROM orders o WHERE o.branch_id = b.id AND o.status NOT IN ('completed', 'cancelled')) AS openOrders`;
const FROM = "FROM branches b LEFT JOIN uploads ph ON ph.id = b.photo_id";

const toBranch = (row) =>
  row
    ? {
        ...row,
        latitude: row.latitude === null ? null : Number(row.latitude),
        longitude: row.longitude === null ? null : Number(row.longitude),
        deliveryRadiusKm: row.deliveryRadiusKm === null ? null : Number(row.deliveryRadiusKm),
        dineIn: !!row.dineIn,
        pickup: !!row.pickup,
        delivery: !!row.delivery,
        isActive: !!row.isActive,
        photoUrl: photoUrl(row.photoKey),
        tableCount: Number(row.tableCount),
        staffCount: Number(row.staffCount),
        openOrders: Number(row.openOrders),
      }
    : null;

const SORT = { name: "b.name", createdAt: "b.created_at", openOrders: "openOrders" };

export async function listBranches({ search, active, deleted = false, sort = "name", order = "asc", page = 1, limit = 50 }) {
  const where = [deleted ? "b.deleted_at IS NOT NULL" : "b.deleted_at IS NULL"];
  const params = [];
  if (active !== undefined) {
    where.push("b.is_active = ?");
    params.push(active ? 1 : 0);
  }
  if (search) {
    where.push("(b.name LIKE ? OR b.address LIKE ?)");
    params.push(`%${search}%`, `%${search}%`);
  }
  const orderSql = `${SORT[sort] ?? SORT.name} ${order === "desc" ? "DESC" : "ASC"}, b.id ASC`;
  const result = await pagedQuery({ select: SELECT, from: FROM, where, params, orderSql, page, limit });
  const branches = result.rows.map(toBranch);
  const hours = await hoursOf(branches.map((b) => b.id));
  return { branches: branches.map((b) => ({ ...b, hours: hours.get(b.id) ?? [] })), total: result.total, page, limit, pages: result.pages };
}

/** Every active branch (for customers), with its hours. */
export async function activeBranches() {
  const [rows] = await pool.query(`${SELECT} ${FROM} WHERE b.deleted_at IS NULL AND b.is_active = 1 ORDER BY b.name`);
  const branches = rows.map(toBranch);
  const hours = await hoursOf(branches.map((b) => b.id));
  return branches.map((b) => ({ ...b, hours: hours.get(b.id) ?? [] }));
}

export async function findBranch(id, { includeDeleted = false } = {}, db = pool) {
  const [rows] = await db.execute(`${SELECT} ${FROM} WHERE b.id = ? ${includeDeleted ? "" : "AND b.deleted_at IS NULL"}`, [id]);
  const branch = toBranch(rows[0]);
  return branch ? { ...branch, hours: (await hoursOf([branch.id], db)).get(branch.id) ?? [] } : null;
}

export async function findBranchBySlug(slug) {
  const [rows] = await pool.execute(`SELECT b.id ${FROM} WHERE b.slug = ? AND b.deleted_at IS NULL`, [slug]);
  return rows[0] ? findBranch(rows[0].id) : null;
}

/** Finds the branch even when soft-deleted: names and slugs stay reserved. */
export async function findBranchByName(name) {
  const [rows] = await pool.execute("SELECT id, deleted_at AS deletedAt FROM branches WHERE name = ?", [name]);
  return rows[0] ?? null;
}
export async function findBranchIdBySlug(slug) {
  const [rows] = await pool.execute("SELECT id, deleted_at AS deletedAt FROM branches WHERE slug = ?", [slug]);
  return rows[0] ?? null;
}

const COLUMNS = {
  name: "name",
  slug: "slug",
  address: "address",
  phone: "phone",
  latitude: "latitude",
  longitude: "longitude",
  dineIn: "dine_in",
  pickup: "pickup",
  delivery: "delivery",
  deliveryRadiusKm: "delivery_radius_km",
  deliveryFee: "delivery_fee",
  deliveryMinOrder: "delivery_min_order",
  prepMinutes: "prep_minutes",
  photoId: "photo_id",
};
const value = (v) => (typeof v === "boolean" ? (v ? 1 : 0) : v);

export async function insertBranch(db, fields) {
  const keys = Object.keys(fields).filter((k) => COLUMNS[k] && fields[k] !== undefined);
  const [result] = await db.execute(
    `INSERT INTO branches (${keys.map((k) => COLUMNS[k]).join(", ")}) VALUES (${placeholders(keys)})`,
    keys.map((k) => value(fields[k])),
  );
  return result.insertId;
}

export async function updateBranch(db, id, fields) {
  const keys = Object.keys(fields).filter((k) => COLUMNS[k] && fields[k] !== undefined);
  if (!keys.length) return;
  await db.execute(`UPDATE branches SET ${keys.map((k) => `${COLUMNS[k]} = ?`).join(", ")} WHERE id = ?`, [...keys.map((k) => value(fields[k])), id]);
}

export const setBranchActive = (id, isActive) => pool.execute("UPDATE branches SET is_active = ? WHERE id = ?", [isActive ? 1 : 0, id]);
export const softDeleteBranch = (id) => pool.execute("UPDATE branches SET deleted_at = UTC_TIMESTAMP(), is_active = 0 WHERE id = ?", [id]);
export const restoreBranch = (id) => pool.execute("UPDATE branches SET deleted_at = NULL, is_active = 0 WHERE id = ?", [id]);
/** Stops new orders until a moment (null: take orders again). */
export const pauseBranch = (id, until) => pool.execute("UPDATE branches SET paused_until = ? WHERE id = ?", [until, id]);

/** Opening hours by branch id: Map(id → [{ weekday, opens: "HH:MM", closes: "HH:MM" }]). */
export async function hoursOf(ids, db = pool) {
  const map = new Map(ids.map((id) => [id, []]));
  if (!ids.length) return map;
  const [rows] = await db.query(
    "SELECT branch_id AS branchId, weekday, TIME_FORMAT(opens, '%H:%i') AS opens, TIME_FORMAT(closes, '%H:%i') AS closes FROM branch_hours WHERE branch_id IN (?) ORDER BY weekday, opens",
    [ids],
  );
  for (const { branchId, ...h } of rows) map.get(branchId)?.push(h);
  return map;
}

/** Replaces a branch's opening hours. */
export async function setHours(db, branchId, hours) {
  await db.execute("DELETE FROM branch_hours WHERE branch_id = ?", [branchId]);
  for (const h of hours) await db.execute("INSERT INTO branch_hours (branch_id, weekday, opens, closes) VALUES (?, ?, ?, ?)", [branchId, h.weekday, h.opens, h.closes]);
}

// ── Tables ─────────────────────────────────────────────

const TABLE_SELECT = `SELECT t.id, t.branch_id AS branchId, t.label, t.seats, t.qr_key AS qrKey, t.is_active AS isActive, t.created_at AS createdAt,
  (SELECT COUNT(*) FROM orders o WHERE o.table_id = t.id AND o.status NOT IN ('completed', 'cancelled')) AS openOrders
  FROM branch_tables t`;
const toTable = (row) => (row ? { ...row, isActive: !!row.isActive, openOrders: Number(row.openOrders) } : null);

/** A new QR code secret: 16 characters, enough that nobody guesses a table. */
export const newQrKey = () => crypto.randomBytes(12).toString("base64url");

export async function tablesOf(branchId) {
  const [rows] = await pool.execute(`${TABLE_SELECT} WHERE t.branch_id = ? AND t.deleted_at IS NULL ORDER BY LENGTH(t.label), t.label`, [branchId]);
  return rows.map(toTable);
}

export async function findTable(id, branchId) {
  const [rows] = await pool.execute(`${TABLE_SELECT} WHERE t.id = ? AND t.branch_id = ? AND t.deleted_at IS NULL`, [id, branchId]);
  return toTable(rows[0]);
}

/** The table a QR code opens, with its branch id; only an active table of an active branch. */
export async function findTableByQr(qrKey) {
  if (!/^[\w-]{16}$/.test(String(qrKey))) return null;
  const [rows] = await pool.execute(
    `${TABLE_SELECT} INNER JOIN branches b ON b.id = t.branch_id
     WHERE t.qr_key = ? AND t.deleted_at IS NULL AND t.is_active = 1 AND b.deleted_at IS NULL AND b.is_active = 1`,
    [qrKey],
  );
  return toTable(rows[0]);
}

export async function insertTable({ branchId, label, seats }) {
  const [result] = await pool.execute("INSERT INTO branch_tables (branch_id, label, seats, qr_key) VALUES (?, ?, ?, ?)", [branchId, label, seats, newQrKey()]);
  return result.insertId;
}
export const updateTable = (id, { label, seats, isActive }) =>
  pool.execute("UPDATE branch_tables SET label = ?, seats = ?, is_active = ? WHERE id = ?", [label, seats, isActive ? 1 : 0, id]);
export const renewTableQr = (id) => pool.execute("UPDATE branch_tables SET qr_key = ? WHERE id = ?", [newQrKey(), id]);
/** A deleted table frees its label for a new one. */
export const deleteTable = (id) => pool.execute("UPDATE branch_tables SET deleted_at = UTC_TIMESTAMP(), is_active = 0, label = CONCAT(label, ' (deleted ', id, ')') WHERE id = ?", [id]);
export async function tableLabelTaken(branchId, label, exceptId = 0) {
  const [rows] = await pool.execute("SELECT 1 FROM branch_tables WHERE branch_id = ? AND label = ? AND id <> ? AND deleted_at IS NULL", [branchId, label, exceptId]);
  return rows.length > 0;
}
