import { P } from "../config/permissions.js";
import { activeBranches, findBranch, findBranchBySlug, findTableByQr } from "../db/branches.js";
import { publicCurrencies } from "../db/exchangeRates.js";
import { branchMenu, popularDishes } from "../db/menu.js";
import { REFERENCE_RE, addUpdate, findKeyByPhone, findOrder, findOrderByKey, lockOrder, ordersOf, setStatus } from "../db/orders.js";
import { withTransaction } from "../db/pool.js";
import { branchState } from "../services/branchState.js";
import { customerPage } from "../services/customerView.js";
import { placeOrder } from "../services/newOrder.js";
import { HttpError } from "../utils/http.js";
import { parseOptionalText, parsePhone, parseText } from "../utils/validate.js";

// What customers use, with or without an account: the branches and their
// menus, a table's QR code, placing an order, and following it from its
// private link (/o/<key>), the only thing that opens it.

/** A branch as customers see it. */
const forPublic = (b) => ({
  id: b.id,
  name: b.name,
  slug: b.slug,
  address: b.address,
  phone: b.phone,
  latitude: b.latitude,
  longitude: b.longitude,
  photoUrl: b.photoUrl,
  modes: { dineIn: b.dineIn, pickup: b.pickup, delivery: b.delivery },
  delivery: b.delivery ? { radiusKm: b.deliveryRadiusKm, fee: b.deliveryFee, minOrder: b.deliveryMinOrder } : null,
  prepMinutes: b.prepMinutes,
  hours: b.hours,
  state: branchState(b),
});

async function byKey(req) {
  const order = await findOrderByKey(req.params.key);
  if (!order) throw new HttpError(404, "This link does not open an order. Check that it was copied in full.");
  return order;
}

// GET /public/currencies — what customers can see prices in: RWF, then each active rate
export async function currencies(req, res) {
  res.json({ currencies: await publicCurrencies() });
}

// GET /public/branches
export async function branches(req, res) {
  res.json({ branches: (await activeBranches()).map(forPublic) });
}

// GET /public/highlights — for the landing page: the branches, and the dishes to show off
export async function highlights(req, res) {
  const [list, dishes] = await Promise.all([activeBranches(), popularDishes(10)]);
  res.json({ branches: list.map(forPublic), dishes });
}

// GET /public/branches/:slug — the branch and its menu
export async function branchWithMenu(req, res) {
  const branch = await findBranchBySlug(String(req.params.slug));
  if (!branch || !branch.isActive) throw new HttpError(404, "This branch does not exist or is closed for good");
  res.json({ branch: forPublic(branch), categories: await branchMenu(branch.id) });
}

// GET /public/tables/:qrKey — what a table's QR code opens: the table and its branch's menu
export async function table(req, res) {
  const found = await findTableByQr(req.params.qrKey);
  if (!found) throw new HttpError(404, "This QR code does not open a table any more. Ask a waiter.");
  const branch = await findBranch(found.branchId);
  if (!branch.dineIn) throw new HttpError(409, `${branch.name} does not take orders at the table. Ask a waiter.`);
  res.json({ table: { label: found.label, key: req.params.qrKey }, branch: forPublic(branch), categories: await branchMenu(branch.id) });
}

// POST /public/orders { mode, branchId | tableKey, items: [{ dishId, quantity, choiceIds?, note? }], name?, phone?, address?, latitude?, longitude?, note?, scheduledFor?, website }
// `website` is a field people never see: only robots fill it in.
export async function create(req, res) {
  if (req.body.website) throw new HttpError(400, "Your order could not be sent");
  const user = req.user?.permissions?.includes(P.PLACE_ORDERS) ? req.user : null;
  const { id, key } = await placeOrder(req.body, user);
  res.status(201).json({ message: "Order sent", key, ...(await customerPage(await findOrder(id))) });
}

// GET /public/orders/:key
export async function show(req, res) {
  const order = await byKey(req);
  res.json({ key: req.params.key, ...(await customerPage(order)) });
}

// POST /public/orders/:key/cancel { reason? } — only before the restaurant accepts it
export async function cancel(req, res) {
  const order = await byKey(req);
  const reason = parseOptionalText(req.body.reason, "The reason", 255);
  await withTransaction(async (db) => {
    const locked = await lockOrder(db, order.id);
    if (locked.status !== "placed") throw new HttpError(409, "The restaurant has already accepted this order. Call them to change it.");
    await setStatus(db, locked, "cancelled", { reason: reason ?? "Cancelled by the customer" });
    await addUpdate(db, order.id, { fromStatus: "placed", toStatus: "cancelled", comment: reason ?? "", fromCustomer: true, authorId: order.customerId });
  });
  res.json({ message: "Order cancelled", key: req.params.key, ...(await customerPage(await findOrder(order.id))) });
}

// POST /public/orders/:key/messages { comment } — a question or more about the order
export async function message(req, res) {
  const comment = parseText(req.body.comment, "Your message", { min: 1, max: 1000 });
  const order = await byKey(req);
  if (order.status === "completed" || order.status === "cancelled") throw new HttpError(409, "This order is finished. Call the branch if something is wrong.");
  await withTransaction(async (db) => {
    await lockOrder(db, order.id);
    await addUpdate(db, order.id, { comment, fromCustomer: true, authorId: order.customerId });
  });
  res.status(201).json({ message: "Sent", key: req.params.key, ...(await customerPage(await findOrder(order.id))) });
}

// POST /public/orders/find { reference, phone } — the private link again, for someone who lost it
export async function find(req, res) {
  const reference = String(req.body.reference ?? "").trim().toUpperCase().replace(/^#/, "");
  const phone = parsePhone(req.body.phone, { required: true });
  const key = REFERENCE_RE.test(reference) ? await findKeyByPhone(reference, phone) : null;
  // the same answer whether the reference or the phone is wrong
  if (!key) throw new HttpError(404, "No order matches this reference and phone number");
  res.json({ key });
}

// GET /me/orders — a signed-in customer's orders, each with its link's key
export async function mine(req, res) {
  res.json({ orders: await ordersOf(req.user.id) });
}
