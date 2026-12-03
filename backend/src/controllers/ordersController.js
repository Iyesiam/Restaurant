import { P } from "../config/permissions.js";
import { findBranch } from "../db/branches.js";
import {
  FINISHED,
  FLOW,
  MODES,
  PAYMENT_STATUSES,
  STATUSES,
  addUpdate,
  findOrder,
  listOrders,
  lockOrder,
  orderSummary,
  orderUpdates,
  setPayment,
  setRider,
  setStatus,
} from "../db/orders.js";
import { withTransaction } from "../db/pool.js";
import { findUserById, listHoldersOf } from "../db/users.js";
import { statusInWords } from "../services/customerView.js";
import { HttpError } from "../utils/http.js";
import { oneOf, parseId, parseOptionalText, parsePaging, parseSearch, parseText } from "../utils/validate.js";

// The staff side of orders. Each branch's staff work their branch's orders:
// accept, prepare, mark ready, serve, hand to a rider, deliver; take payment;
// add notes or message the customer. Head office works every branch and may
// cancel or refund any order. Every step is an update with a comment.

const isHeadOffice = (user) => user.permissions.includes(P.MANAGE_ORDERS);

/** The branch whose orders this person works: theirs, or for head office the one asked (null: all). */
function scopeOf(req) {
  if (isHeadOffice(req.user)) return req.query.branchId ? parseId(req.query.branchId, "branch") : null;
  if (!req.user.branchId) throw new HttpError(403, "You are not in a branch yet. Ask head office to put you in one.");
  return req.user.branchId;
}

async function loadOrder(req) {
  const order = await findOrder(parseId(req.params.id, "order id"));
  if (!order || (!isHeadOffice(req.user) && order.branchId !== req.user.branchId)) throw new HttpError(404, "Order not found");
  return order;
}

/** What this person may do next with the order: the next steps of its way, and cancel. */
function nextSteps(order) {
  if (FINISHED.includes(order.status)) return [];
  const flow = FLOW[order.mode];
  return flow.slice(flow.indexOf(order.status) + 1);
}

async function respond(res, status, message, orderId) {
  const order = await findOrder(orderId);
  res.status(status).json({ message, order, updates: await orderUpdates(orderId), nextSteps: nextSteps(order) });
}

// GET /admin/orders?branchId=&status=active|today|<status>&mode=&search=&sort=board|newest|oldest|total&page=&limit=
export async function getOrders(req, res) {
  const status = req.query.status;
  if (status && status !== "active" && status !== "today" && !STATUSES.includes(status)) throw new HttpError(400, "Invalid status");
  res.json(
    await listOrders({
      branchId: scopeOf(req),
      status,
      mode: oneOf(req.query.mode, MODES, "way to order"),
      search: parseSearch(req.query.search),
      riderId: req.query.rider === "me" ? req.user.id : undefined,
      sort: req.query.sort,
      ...parsePaging(req.query, { defaultLimit: 50 }),
    }),
  );
}

// GET /admin/orders/summary?branchId= — the board's counts
export async function getSummary(req, res) {
  res.json({ summary: await orderSummary({ branchId: scopeOf(req) }) });
}

// GET /admin/orders/:id — with every update (staff notes included) and its next steps
export async function getOrder(req, res) {
  const order = await loadOrder(req);
  res.json({ order, updates: await orderUpdates(order.id), nextSteps: nextSteps(order) });
}

// PUT /admin/orders/:id/status { status, comment? }
// Forward along the order's way (steps may be skipped), or cancelled with a reason.
export async function moveOrder(req, res) {
  const order = await loadOrder(req);
  const status = oneOf(req.body.status, STATUSES, "status");
  if (!status) throw new HttpError(400, "Choose the new status");
  const comment = parseOptionalText(req.body.comment, "The comment", 1000);
  if (FINISHED.includes(order.status)) throw new HttpError(409, `This order is already ${order.status}`);
  if (status === "cancelled") {
    if (!comment || comment.length < 3) throw new HttpError(400, "Say why the order is cancelled: the customer sees it");
    // once it is cooked, only head office cancels (the food is made)
    if (!isHeadOffice(req.user) && ["ready", "on_the_way"].includes(order.status)) throw new HttpError(403, "This order is already ready: ask head office to cancel it");
  } else {
    if (!FLOW[order.mode].includes(status)) throw new HttpError(400, `A ${order.mode.replace("_", "-")} order does not go "${status.replace(/_/g, " ")}"`);
    if (FLOW[order.mode].indexOf(status) <= FLOW[order.mode].indexOf(order.status)) throw new HttpError(409, `This order is already past "${status.replace(/_/g, " ")}"`);
    if (status === "on_the_way" && !order.riderId) throw new HttpError(409, "Choose the rider first");
  }

  const branch = await findBranch(order.branchId, { includeDeleted: true });
  await withTransaction(async (db) => {
    const locked = await lockOrder(db, order.id);
    if (locked.status !== order.status) throw new HttpError(409, "Someone else just changed this order: look again");
    await setStatus(db, locked, status, { userId: req.user.id, prepMinutes: branch.prepMinutes, reason: status === "cancelled" ? comment : null });
    await addUpdate(db, order.id, { authorId: req.user.id, fromStatus: order.status, toStatus: status, comment: comment ?? "" });
  });
  await respond(res, 200, statusInWords(status, order.mode).split(":")[0], order.id);
}

// PUT /admin/orders/:id/payment { status: paid|unpaid|refunded } — refunds are head office's
export async function markPayment(req, res) {
  const order = await loadOrder(req);
  const status = oneOf(req.body.status, PAYMENT_STATUSES, "payment status");
  if (!status) throw new HttpError(400, "Choose paid, unpaid or refunded");
  if (status === order.paymentStatus) throw new HttpError(409, `This order is already ${status}`);
  if (status === "refunded" && (!isHeadOffice(req.user) || order.paymentStatus !== "paid")) {
    throw new HttpError(order.paymentStatus !== "paid" ? 409 : 403, order.paymentStatus !== "paid" ? "Only a paid order can be refunded" : "Only head office marks refunds");
  }
  if (status === "unpaid" && order.paymentStatus === "refunded") throw new HttpError(409, "This order was refunded");
  const words = { paid: `Paid: ${order.total.toLocaleString("en-US")} RWF`, unpaid: "Payment taken back: marked unpaid", refunded: "Refunded" };
  await withTransaction(async (db) => {
    await lockOrder(db, order.id);
    await setPayment(db, order.id, status, req.user.id);
    await addUpdate(db, order.id, { authorId: req.user.id, comment: words[status], internal: true });
  });
  await respond(res, 200, words[status], order.id);
}

// PUT /admin/orders/:id/rider { userId } — who delivers it (null: nobody yet). The rider must work at the order's branch.
export async function assignRider(req, res) {
  const order = await loadOrder(req);
  if (order.mode !== "delivery") throw new HttpError(400, "Only a delivery has a rider");
  if (FINISHED.includes(order.status)) throw new HttpError(409, `This order is already ${order.status}`);
  const userId = req.body.userId === null || req.body.userId === undefined || req.body.userId === "" ? null : parseId(req.body.userId, "rider");
  let rider = null;
  if (userId) {
    rider = await findUserById(userId);
    const staff = await listHoldersOf([P.WORK_ORDERS]);
    if (!rider || rider.status !== "active" || rider.branchId !== order.branchId || !staff.some((s) => s.id === userId)) {
      throw new HttpError(400, "The rider must be active staff of this order's branch");
    }
  }
  await withTransaction(async (db) => {
    await lockOrder(db, order.id);
    await setRider(db, order.id, userId, req.user.id);
    await addUpdate(db, order.id, { authorId: req.user.id, comment: rider ? `Rider: ${rider.fullName}` : "No rider now", internal: true });
  });
  await respond(res, 200, rider ? `${rider.fullName} delivers it` : "Nobody delivers it now", order.id);
}

// POST /admin/orders/:id/updates { comment, reply? } — a note among staff, or with reply: true, a message the customer sees
export async function addNote(req, res) {
  const order = await loadOrder(req);
  const comment = parseText(req.body.comment, "A comment", { min: 2, max: 1000 });
  const reply = req.body.reply === true;
  await withTransaction(async (db) => {
    await lockOrder(db, order.id);
    await addUpdate(db, order.id, { authorId: req.user.id, comment, internal: !reply });
  });
  await respond(res, 201, reply ? "Sent to the customer" : "Note added", order.id);
}

// GET /admin/orders/riders?branchId= — who can deliver: active staff of the branch who work orders
export async function getRiders(req, res) {
  const branchId = isHeadOffice(req.user) ? parseId(req.query.branchId, "branch") : req.user.branchId;
  if (!branchId) throw new HttpError(403, "You are not in a branch yet");
  const staff = await listHoldersOf([P.WORK_ORDERS]);
  res.json({ riders: staff.filter((s) => s.branchId === branchId).map(({ id, fullName }) => ({ id, fullName })) });
}
