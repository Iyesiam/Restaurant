import { findBranch, findTableByQr } from "../db/branches.js";
import { addUpdate, insertOrder, MODES } from "../db/orders.js";
import { withTransaction } from "../db/pool.js";
import { HttpError } from "../utils/http.js";
import { oneOf, parseCoordinates, parseId, parseOptionalText, parsePhone, parseText } from "../utils/validate.js";
import { branchState, kilometres } from "./branchState.js";
import { isOpenAt, whenInWords } from "./hours.js";
import { priceItems } from "./pricing.js";

// Placing an order, from a customer (with or without an account). Prices come
// from the branch's menu, never from the browser. At a table the order is
// tied to the table its QR code opened; pick-up and delivery can be for later.

const MODE_WORDS = { dine_in: "at the table", pickup: "for pick-up", delivery: "for delivery" };
const EARLIEST_LATER_MINUTES = 15;
const LATEST_LATER_DAYS = 2;

/** The order from the request body, checked; `user` is the signed-in customer, if any. */
async function parseOrder(body, user) {
  const mode = oneOf(body.mode, MODES, "way to order");
  if (!mode) throw new HttpError(400, "Choose how you want your order: at the table, pick-up or delivery");

  // at a table: the table its QR code opened decides the branch
  let table = null;
  let branchId;
  if (mode === "dine_in") {
    table = await findTableByQr(body.tableKey);
    if (!table) throw new HttpError(400, "Scan the QR code on your table to order to it");
    branchId = table.branchId;
  } else branchId = parseId(body.branchId, "branch");

  const branch = await findBranch(branchId);
  if (!branch || !branch.isActive) throw new HttpError(400, "This branch is not taking orders");
  if (!branch[{ dine_in: "dineIn", pickup: "pickup", delivery: "delivery" }[mode]]) throw new HttpError(400, `${branch.name} does not take orders ${MODE_WORDS[mode]}`);

  // now, or later (pick-up and delivery only), within the branch's hours
  let scheduledFor = null;
  if (body.scheduledFor) {
    if (mode === "dine_in") throw new HttpError(400, "An order at the table is for now");
    scheduledFor = new Date(body.scheduledFor);
    if (Number.isNaN(scheduledFor.getTime())) throw new HttpError(400, "Invalid time");
    const soonest = Date.now() + (EARLIEST_LATER_MINUTES - 1) * 60_000;
    if (scheduledFor.getTime() < soonest) throw new HttpError(400, `A later order is at least ${EARLIEST_LATER_MINUTES} minutes from now`);
    if (scheduledFor.getTime() > Date.now() + LATEST_LATER_DAYS * 86400_000) throw new HttpError(400, `Order at most ${LATEST_LATER_DAYS} days ahead`);
    if (!isOpenAt(branch.hours, scheduledFor)) throw new HttpError(409, `${branch.name} is closed ${whenInWords(scheduledFor)}: choose a time when it is open`);
  } else {
    const state = branchState(branch);
    if (state.paused) throw new HttpError(409, `${branch.name} is very busy and takes no new orders until ${whenInWords(new Date(state.pausedUntil)).replace(/^at /, "")}. ${mode === "dine_in" ? "Ask a waiter." : "Try again then, or order for later."}`);
    if (!state.open) {
      throw new HttpError(409, state.opensAt ? `${branch.name} is closed. It opens ${whenInWords(new Date(state.opensAt))}${mode === "dine_in" ? "." : ": order for then if you like."}` : `${branch.name} is closed.`);
    }
  }

  // who it is for: a signed-in customer's account fills in what is not typed
  const contactName = parseOptionalText(body.name, "Your name", 120) ?? user?.fullName ?? null;
  const contactPhone = parsePhone(body.phone) ?? user?.phone ?? null;
  if (mode !== "dine_in") {
    if (!contactName) throw new HttpError(400, "Your name is needed, so staff know whose order it is");
    if (!contactPhone) throw new HttpError(400, mode === "delivery" ? "Your phone number is needed, so the rider can find you" : "Your phone number is needed, in case the restaurant must reach you");
  }

  // delivery: where, within the branch's area, and enough to deliver
  let delivery = { address: null, latitude: null, longitude: null };
  if (mode === "delivery") {
    const { latitude, longitude } = parseCoordinates(body.latitude, body.longitude, { required: true });
    delivery = { address: parseText(body.address, "The delivery address", { min: 3, max: 255 }), latitude, longitude };
    const km = kilometres(branch, delivery);
    if (km > branch.deliveryRadiusKm) {
      throw new HttpError(409, `${branch.name} delivers up to ${branch.deliveryRadiusKm} km away; this address is about ${Math.round(km * 10) / 10} km. Choose another branch or pick-up.`);
    }
  }

  const { lines, subtotal } = await priceItems(branch.id, body.items);
  if (mode === "delivery" && subtotal < branch.deliveryMinOrder) {
    throw new HttpError(409, `Delivery from ${branch.name} starts at ${branch.deliveryMinOrder.toLocaleString("en-US")} RWF of food; this order is ${subtotal.toLocaleString("en-US")} RWF`);
  }
  const deliveryFee = mode === "delivery" ? branch.deliveryFee : 0;

  return {
    branch,
    lines,
    order: {
      branchId: branch.id,
      mode,
      tableId: table?.id ?? null,
      customerId: user?.id ?? null,
      contactName,
      contactPhone,
      deliveryAddress: delivery.address,
      deliveryLatitude: delivery.latitude,
      deliveryLongitude: delivery.longitude,
      note: parseOptionalText(body.note, "The note", 500),
      scheduledFor,
      subtotal,
      deliveryFee,
      total: subtotal + deliveryFee,
      // paid when it is handed over: at the counter, or to the rider
      paymentMethod: mode === "delivery" ? "on_delivery" : "counter",
    },
  };
}

/** Places the order. Returns { id, reference, key }. */
export async function placeOrder(body, user) {
  const { order, lines } = await parseOrder(body, user);
  return withTransaction(async (db) => {
    const placed = await insertOrder(db, order, lines);
    // a status change carries no words of its own: the step says it
    await addUpdate(db, placed.id, { toStatus: "placed", comment: "", fromCustomer: true, authorId: user?.id ?? null });
    return placed;
  });
}
