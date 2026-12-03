import { withTransaction } from "../db/pool.js";
import {
  deleteTable,
  findBranch,
  findBranchByName,
  findBranchIdBySlug,
  findTable,
  insertBranch,
  insertTable,
  listBranches,
  pauseBranch,
  renewTableQr,
  restoreBranch,
  setBranchActive,
  setHours,
  softDeleteBranch,
  tableLabelTaken,
  tablesOf,
  updateBranch,
  updateTable,
} from "../db/branches.js";
import { P } from "../config/permissions.js";
import { branchState } from "../services/branchState.js";
import { parseHours } from "../services/hours.js";
import { resolvePhoto } from "../services/uploads.js";
import { HttpError } from "../utils/http.js";
import {
  parseCoordinates,
  parseFlag,
  parseId,
  parseInteger,
  parseOptionalText,
  parsePaging,
  parsePhone,
  parsePrice,
  parseSearch,
  parseText,
  slugify,
} from "../utils/validate.js";

// Branches: head office creates them and sets their hours, how customers can
// order there, the delivery area and the tables. Branch staff pause and
// resume orders at their own branch. Like every record: create, edit,
// activate or deactivate, soft delete and restore.

const withState = (branch) => (branch ? { ...branch, state: branchState(branch) } : null);

async function loadBranch(req, { deleted = false } = {}) {
  const branch = await findBranch(parseId(req.params.id, "branch id"), { includeDeleted: deleted });
  if (!branch || !!branch.deletedAt !== deleted) throw new HttpError(404, "Branch not found");
  return branch;
}

/** Head office works every branch; staff only their own. */
function assertCanWork(user, branch) {
  if (user.permissions.includes(P.MANAGE_BRANCHES) || user.permissions.includes(P.MANAGE_ORDERS)) return;
  if (user.branchId !== branch.id) throw new HttpError(403, "You can only change your own branch");
}

async function parseBody(body, current = null) {
  const name = parseText(body.name, "A name", { min: 2, max: 100 });
  const slug = slugify(body.slug || name);
  if (slug.length < 2) throw new HttpError(400, "The address name needs letters or numbers");
  const { latitude, longitude } = parseCoordinates(body.latitude, body.longitude);
  const fields = {
    name,
    slug,
    address: parseOptionalText(body.address, "The address", 255),
    phone: parsePhone(body.phone),
    latitude,
    longitude,
    dineIn: parseFlag(body.dineIn, true),
    pickup: parseFlag(body.pickup, true),
    delivery: parseFlag(body.delivery, false),
    deliveryRadiusKm: body.deliveryRadiusKm === "" || body.deliveryRadiusKm === null || body.deliveryRadiusKm === undefined ? null : Number(body.deliveryRadiusKm),
    deliveryFee: parsePrice(body.deliveryFee, "The delivery fee", { fallback: 0 }),
    deliveryMinOrder: parsePrice(body.deliveryMinOrder, "The minimum order for delivery", { fallback: 0 }),
    prepMinutes: parseInteger(body.prepMinutes, "The usual preparation time", { min: 1, max: 240, fallback: 20 }),
  };
  if (fields.deliveryRadiusKm !== null && (!Number.isFinite(fields.deliveryRadiusKm) || fields.deliveryRadiusKm <= 0 || fields.deliveryRadiusKm > 100)) {
    throw new HttpError(400, "The delivery radius must be from 0.1 to 100 km");
  }
  if (!fields.dineIn && !fields.pickup && !fields.delivery) throw new HttpError(400, "Choose at least one way to order: at the table, pick-up or delivery");
  if (fields.delivery && (latitude === null || fields.deliveryRadiusKm === null)) {
    throw new HttpError(400, "For delivery, set the branch's place on the map and how far it delivers");
  }
  let hours;
  if (body.hours !== undefined) {
    try {
      hours = parseHours(body.hours);
    } catch (err) {
      throw new HttpError(400, err.message);
    }
  }
  const taken = await findBranchByName(name);
  if (taken && taken.id !== current?.id) throw new HttpError(409, taken.deletedAt ? "A deleted branch already uses this name. Restore it instead." : "A branch with this name already exists");
  const slugTaken = await findBranchIdBySlug(slug);
  if (slugTaken && slugTaken.id !== current?.id) throw new HttpError(409, "Another branch already uses this address name");
  return { fields, hours, photo: body.photo };
}

// GET /admin/branches?search=&active=&deleted=true&sort=name|createdAt|openOrders&order=&page=&limit=
export async function getBranches(req, res) {
  const active = req.query.active === "true" ? true : req.query.active === "false" ? false : undefined;
  const result = await listBranches({ search: parseSearch(req.query.search), active, deleted: req.query.deleted === "true", sort: req.query.sort, order: req.query.order, ...parsePaging(req.query, { defaultLimit: 50 }) });
  res.json({ ...result, branches: result.branches.map(withState) });
}

// GET /admin/branches/:id — with its tables. Branch staff read only their own
// branch: its tables' QR codes let anyone order to those tables.
export async function getBranch(req, res) {
  const branch = await loadBranch(req);
  const headOffice = [P.MANAGE_BRANCHES, P.MANAGE_MENU, P.MANAGE_ORDERS].some((p) => req.user.permissions.includes(p));
  if (!headOffice && req.user.branchId !== branch.id) throw new HttpError(404, "Branch not found");
  res.json({ branch: withState(branch), tables: await tablesOf(branch.id) });
}

// POST /admin/branches { name, slug?, address?, phone?, latitude?, longitude?, dineIn, pickup, delivery, deliveryRadiusKm?, deliveryFee?, deliveryMinOrder?, prepMinutes?, hours?, photo? }
export async function createBranch(req, res) {
  const { fields, hours, photo } = await parseBody(req.body);
  const id = await withTransaction(async (db) => {
    const photoId = await resolvePhoto(photo, null, db);
    const branchId = await insertBranch(db, { ...fields, photoId: photoId ?? null });
    if (hours) await setHours(db, branchId, hours);
    return branchId;
  });
  res.status(201).json({ message: "Branch created", branch: withState(await findBranch(id)) });
}

// PUT /admin/branches/:id
export async function editBranch(req, res) {
  const branch = await loadBranch(req);
  const { fields, hours, photo } = await parseBody(req.body, branch);
  await withTransaction(async (db) => {
    const photoId = await resolvePhoto(photo, branch.photoId, db);
    await updateBranch(db, branch.id, { ...fields, ...(photoId !== undefined ? { photoId } : {}) });
    if (hours) await setHours(db, branch.id, hours);
  });
  res.json({ message: "Branch saved", branch: withState(await findBranch(branch.id)) });
}

// PUT /admin/branches/:id/activate
export async function activateBranch(req, res) {
  const branch = await loadBranch(req);
  await setBranchActive(branch.id, true);
  res.json({ message: `${branch.name} is open for orders again`, branch: withState(await findBranch(branch.id)) });
}

// PUT /admin/branches/:id/deactivate — customers stop seeing it; its orders in progress go on
export async function deactivateBranch(req, res) {
  const branch = await loadBranch(req);
  await setBranchActive(branch.id, false);
  res.json({ message: `${branch.name} no longer takes orders`, branch: withState(await findBranch(branch.id)) });
}

// DELETE /admin/branches/:id — soft delete; a branch with orders in progress must finish them first
export async function deleteBranch(req, res) {
  const branch = await loadBranch(req);
  if (branch.openOrders > 0) throw new HttpError(409, `${branch.name} has ${branch.openOrders} order${branch.openOrders === 1 ? "" : "s"} in progress. Finish them first.`);
  await softDeleteBranch(branch.id);
  res.json({ message: "Branch deleted" });
}

// PUT /admin/branches/:id/restore — comes back inactive
export async function restoreDeletedBranch(req, res) {
  const branch = await loadBranch(req, { deleted: true });
  await restoreBranch(branch.id);
  res.json({ message: "Branch restored (inactive)", branch: withState(await findBranch(branch.id)) });
}

// PUT /admin/branches/:id/pause { minutes } — no new orders for a while (0: take orders again).
// Staff pause their own branch; head office any.
export async function pauseOrders(req, res) {
  const branch = await loadBranch(req);
  assertCanWork(req.user, branch);
  const minutes = parseInteger(req.body.minutes, "How long", { min: 0, max: 24 * 60 });
  await pauseBranch(branch.id, minutes ? new Date(Date.now() + minutes * 60_000) : null);
  res.json({
    message: minutes ? `${branch.name} takes no new orders for ${minutes} minutes` : `${branch.name} takes orders again`,
    branch: withState(await findBranch(branch.id)),
  });
}

// ── Tables ─────────────────────────────────────────────

function parseTable(body) {
  return {
    label: parseText(body.label, "The table's name", { min: 1, max: 30 }),
    seats: parseInteger(body.seats, "Seats", { min: 1, max: 99, fallback: null }),
    isActive: parseFlag(body.isActive, true),
  };
}

// POST /admin/branches/:id/tables { label, seats? }  or  { count, prefix? } to add several: "Table 1" … "Table 12"
export async function addTables(req, res) {
  const branch = await loadBranch(req);
  if (req.body.count !== undefined) {
    const count = parseInteger(req.body.count, "How many tables", { min: 1, max: 100 });
    const prefix = parseText(req.body.prefix ?? "Table", "The name", { max: 20 });
    const existing = await tablesOf(branch.id);
    let n = 0;
    for (let i = 1, added = 0; added < count && i < 1000; i++) {
      const label = `${prefix} ${i}`;
      if (existing.some((t) => t.label === label)) continue;
      await insertTable({ branchId: branch.id, label, seats: null });
      added++;
      n = added;
    }
    return res.status(201).json({ message: `${n} table${n === 1 ? "" : "s"} added`, tables: await tablesOf(branch.id) });
  }
  const table = parseTable(req.body);
  if (await tableLabelTaken(branch.id, table.label)) throw new HttpError(409, `${branch.name} already has "${table.label}"`);
  await insertTable({ branchId: branch.id, ...table });
  res.status(201).json({ message: `${table.label} added`, tables: await tablesOf(branch.id) });
}

async function loadTable(req, branch) {
  const table = await findTable(parseId(req.params.tableId, "table id"), branch.id);
  if (!table) throw new HttpError(404, "Table not found");
  return table;
}

// PUT /admin/branches/:id/tables/:tableId { label, seats?, isActive }
export async function editTable(req, res) {
  const branch = await loadBranch(req);
  const table = await loadTable(req, branch);
  const fields = parseTable(req.body);
  if (await tableLabelTaken(branch.id, fields.label, table.id)) throw new HttpError(409, `${branch.name} already has "${fields.label}"`);
  await updateTable(table.id, fields);
  res.json({ message: `${fields.label} saved`, tables: await tablesOf(branch.id) });
}

// PUT /admin/branches/:id/tables/:tableId/new-qr — the old QR code stops working (a copied or damaged code)
export async function newTableQr(req, res) {
  const branch = await loadBranch(req);
  const table = await loadTable(req, branch);
  await renewTableQr(table.id);
  res.json({ message: `${table.label} has a new QR code: print it and replace the old one`, tables: await tablesOf(branch.id) });
}

// DELETE /admin/branches/:id/tables/:tableId
export async function removeTable(req, res) {
  const branch = await loadBranch(req);
  const table = await loadTable(req, branch);
  if (table.openOrders > 0) throw new HttpError(409, `${table.label} has an order in progress`);
  await deleteTable(table.id);
  res.json({ message: `${table.label} deleted`, tables: await tablesOf(branch.id) });
}
