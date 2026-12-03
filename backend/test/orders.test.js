// Ordering at the table, for pick-up and for delivery; following an order
// from its private link; and each branch's staff working their orders.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { ROLE } from "../src/config/permissions.js";
import { startSuite } from "./helpers.js";

const { api, userWithRole, makeBranch, makeDish, stop, pool } = await startSuite();
after(stop);

let admin;
let waiter;
let rider;
let otherStaff;
let customer;
let branch;
let otherBranch;
let tableKey;
let burger;
let soda;

// near Kimironko branch (makeBranch puts it at -1.9441, 30.0619): about 1 km away, and about 12 km away
const NEAR = { latitude: -1.9441, longitude: 30.0709 };
const FAR = { latitude: -1.8441, longitude: 30.1219 };

before(async () => {
  admin = await userWithRole("manager", ROLE.ADMIN);
  branch = await makeBranch(admin.token, { name: "Kimironko" });
  otherBranch = await makeBranch(admin.token, { name: "Remera" });
  waiter = await userWithRole("waiter", ROLE.AGENT, { branchId: branch.id });
  rider = await userWithRole("rider", ROLE.AGENT, { branchId: branch.id });
  otherStaff = await userWithRole("other", ROLE.AGENT, { branchId: otherBranch.id });
  customer = await userWithRole("carla", ROLE.CUSTOMER);
  await pool.query("UPDATE users SET phone = '+250788000111' WHERE id = ?", [customer.id]);
  tableKey = (await api("POST", `/admin/branches/${branch.id}/tables`, { token: admin.token, body: { label: "Table 4" } })).body.tables[0].qrKey;
  burger = await makeDish(admin.token, {
    name: "Beef burger",
    price: 6500,
    optionGroups: [
      { name: "Size", minChoices: 1, maxChoices: 1, choices: [{ name: "Regular" }, { name: "Large", priceDelta: 1500 }] },
      { name: "Extras", minChoices: 0, maxChoices: 2, choices: [{ name: "Cheese", priceDelta: 500 }, { name: "Egg", priceDelta: 500 }, { name: "Bacon", priceDelta: 1000 }] },
    ],
  });
  soda = await makeDish(admin.token, { name: "Soda", category: "Drinks", price: 1000 });
});

const choice = (name) => burger.optionGroups.flatMap((g) => g.choices).find((c) => c.name === name).id;
const order = (body, token) => api("POST", "/public/orders", { token, body });
const atTable = (items, extra = {}) => order({ mode: "dine_in", tableKey, items, ...extra });
const board = (token, query = "") => api("GET", `/admin/orders${query}`, { token });
const move = (id, status, token, comment) => api("PUT", `/admin/orders/${id}/status`, { token, body: { status, comment } });

test("at the table: prices come from the menu, never from the browser", async () => {
  const res = await atTable([
    { dishId: burger.id, quantity: 2, choiceIds: [choice("Large"), choice("Cheese")], price: 1 },
    { dishId: soda.id, quantity: 3 },
  ]);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const o = res.body.order;
  assert.match(o.reference, /^SV[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(o.tableLabel, "Table 4");
  assert.deepEqual(o.items.map((i) => [i.name, i.optionsText, i.unitPrice, i.quantity, i.lineTotal]), [
    ["Beef burger", "Large · Cheese", 8500, 2, 17000],
    ["Soda", null, 1000, 3, 3000],
  ]);
  assert.equal(o.total, 20000);
  assert.equal(o.paymentMethod, "counter");
  assert.equal(o.statusLabel, "Sent: waiting for the restaurant to accept it");
  assert.equal(o.canCancel, true);
  assert.match(res.body.key, /^[\w-]{32}$/);
});

test("options are checked: a required choice, a group's limit, choices of another dish", async () => {
  assert.equal((await atTable([{ dishId: burger.id, quantity: 1 }])).status, 400);
  assert.equal((await atTable([{ dishId: burger.id, quantity: 1, choiceIds: [choice("Regular"), choice("Large")] }])).status, 400);
  assert.equal((await atTable([{ dishId: burger.id, quantity: 1, choiceIds: [choice("Regular"), choice("Cheese"), choice("Egg"), choice("Bacon")] }])).status, 400);
  assert.equal((await atTable([{ dishId: soda.id, quantity: 1, choiceIds: [choice("Cheese")] }])).status, 400);
  assert.equal((await atTable([{ dishId: soda.id, quantity: 0 }])).status, 400);
  assert.equal((await atTable([])).status, 400);
  // a made-up table code
  assert.equal((await order({ mode: "dine_in", tableKey: "AAAAAAAAAAAAAAAA", items: [{ dishId: soda.id, quantity: 1 }] })).status, 400);
});

test("a sold-out dish, or one this branch does not serve, cannot be ordered", async () => {
  await api("PUT", `/admin/menu/branches/${branch.id}/dishes/${soda.id}`, { token: waiter.token, body: { soldOut: true } });
  const sold = await atTable([{ dishId: soda.id, quantity: 1 }]);
  assert.equal(sold.status, 409);
  assert.match(sold.body.message, /sold out/);
  await api("PUT", `/admin/menu/branches/${branch.id}/dishes/${soda.id}`, { token: waiter.token, body: { soldOut: false } });
  await api("PUT", `/admin/menu/branches/${otherBranch.id}/dishes/${soda.id}`, { token: admin.token, body: { isListed: false } });
  assert.equal((await order({ mode: "pickup", branchId: otherBranch.id, name: "Ana", phone: "0788123456", items: [{ dishId: soda.id, quantity: 1 }] })).status, 409);
});

test("pick-up needs a name and a phone; a signed-in customer's account fills them in", async () => {
  const items = [{ dishId: soda.id, quantity: 2 }];
  assert.equal((await order({ mode: "pickup", branchId: branch.id, items })).status, 400);
  const res = await order({ mode: "pickup", branchId: branch.id, items }, customer.token);
  assert.equal(res.status, 201, res.body.message);
  assert.equal(res.body.order.contactName, "Carla Tester");
  assert.equal(res.body.order.hasPhone, true);
  const mine = await api("GET", "/me/orders", { token: customer.token });
  assert.equal(mine.body.orders.length, 1);
  assert.equal(mine.body.orders[0].visitorKey, res.body.key);
});

test("delivery: within the branch's area, from its minimum, with its fee, paid on delivery", async () => {
  const base = { mode: "delivery", branchId: branch.id, name: "Ana", phone: "0788123456", address: "KG 11 Ave, house 12" };
  const far = await order({ ...base, ...FAR, items: [{ dishId: burger.id, quantity: 1, choiceIds: [choice("Regular")] }] });
  assert.equal(far.status, 409);
  assert.match(far.body.message, /delivers up to 5 km/);
  const small = await order({ ...base, ...NEAR, items: [{ dishId: soda.id, quantity: 1 }] });
  assert.equal(small.status, 409);
  assert.match(small.body.message, /starts at 3,000 RWF/);
  assert.equal((await order({ ...base, items: [{ dishId: soda.id, quantity: 5 }] })).status, 400);
  const ok = await order({ ...base, ...NEAR, items: [{ dishId: soda.id, quantity: 5 }] });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.deepEqual([ok.body.order.subtotal, ok.body.order.deliveryFee, ok.body.order.total], [5000, 1000, 6000]);
  assert.equal(ok.body.order.paymentMethod, "on_delivery");
});

test("a closed branch takes no orders now, but pick-up can be ordered for when it opens; a paused one neither", async () => {
  // open only tomorrow, 10:00–23:00 local time
  const localNow = new Date(Date.now() + 2 * 3600_000);
  const tomorrow = (localNow.getUTCDay() + 6 + 1) % 7;
  const late = await makeBranch(admin.token, { name: "Gisozi", hours: [{ weekday: tomorrow, opens: "10:00", closes: "23:00" }] });
  const items = [{ dishId: soda.id, quantity: 1 }];
  const now = await order({ mode: "pickup", branchId: late.id, name: "Ana", phone: "0788123456", items });
  assert.equal(now.status, 409);
  assert.match(now.body.message, /closed\. It opens tomorrow at 10:00/);
  // tomorrow 11:00 local = 09:00 UTC
  const at = new Date(Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate() + 1, 9, 0));
  const later = await order({ mode: "pickup", branchId: late.id, name: "Ana", phone: "0788123456", items, scheduledFor: at.toISOString() });
  assert.equal(later.status, 201, JSON.stringify(later.body));
  // 08:00 local tomorrow is before it opens
  const early = new Date(at.getTime() - 3 * 3600_000);
  assert.equal((await order({ mode: "pickup", branchId: late.id, name: "Ana", phone: "0788123456", items, scheduledFor: early.toISOString() })).status, 409);

  await api("PUT", `/admin/branches/${branch.id}/pause`, { token: waiter.token, body: { minutes: 20 } });
  const paused = await atTable(items);
  assert.equal(paused.status, 409);
  assert.match(paused.body.message, /takes no new orders/);
  await api("PUT", `/admin/branches/${branch.id}/pause`, { token: waiter.token, body: { minutes: 0 } });
});

test("the private link: the customer follows it, cancels before it is accepted, writes to the branch", async () => {
  const placed = await atTable([{ dishId: soda.id, quantity: 1 }]);
  const key = placed.body.key;
  const seen = await api("GET", `/public/orders/${key}`);
  assert.equal(seen.status, 200);
  assert.deepEqual(seen.body.order.steps.map((s) => [s.key, s.done]), [["placed", true], ["accepted", false], ["preparing", false], ["ready", false], ["completed", false]]);
  const msg = await api("POST", `/public/orders/${key}/messages`, { body: { comment: "No ice please" } });
  assert.equal(msg.body.messages.at(-1).comment, "No ice please");
  assert.equal(msg.body.messages.at(-1).author, "You");
  const cancelled = await api("POST", `/public/orders/${key}/cancel`, { body: {} });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.order.status, "cancelled");
  assert.equal((await api("GET", "/public/orders/not-a-real-link-at-all-000000000")).status, 404);

  // once accepted, only the branch can change it
  const second = await atTable([{ dishId: soda.id, quantity: 1 }]);
  const [[row]] = await pool.query("SELECT id FROM orders WHERE visitor_key = ?", [second.body.key]);
  await move(row.id, "accepted", waiter.token);
  assert.equal((await api("POST", `/public/orders/${second.body.key}/cancel`, { body: {} })).status, 409);
});

test("a lost link comes back with the reference and the phone number", async () => {
  const placed = await order({ mode: "pickup", branchId: branch.id, name: "Ana", phone: "0788 123 456", items: [{ dishId: soda.id, quantity: 1 }] });
  const found = await api("POST", "/public/orders/find", { body: { reference: placed.body.order.reference.toLowerCase(), phone: "0788123456" } });
  assert.equal(found.body.key, placed.body.key);
  assert.equal((await api("POST", "/public/orders/find", { body: { reference: placed.body.order.reference, phone: "0788000000" } })).status, 404);
});

test("each branch's staff see only their branch's orders; head office sees all", async () => {
  await order({ mode: "pickup", branchId: otherBranch.id, name: "Ben", phone: "0788999888", items: [{ dishId: burger.id, quantity: 1, choiceIds: [choice("Regular")] }] });
  const mine = await board(waiter.token, "?status=active");
  assert.ok(mine.body.orders.length > 0);
  assert.ok(mine.body.orders.every((o) => o.branchId === branch.id));
  const theirs = await board(otherStaff.token, "?status=active");
  assert.ok(theirs.body.orders.every((o) => o.branchId === otherBranch.id));
  assert.equal((await api("GET", `/admin/orders/${mine.body.orders[0].id}`, { token: otherStaff.token })).status, 404);
  const all = await board(admin.token, "?status=active");
  assert.ok(new Set(all.body.orders.map((o) => o.branchId)).size >= 2);
  const summary = await api("GET", "/admin/orders/summary", { token: waiter.token });
  assert.ok(summary.body.summary.placed >= 1);
});

test("an order moves forward along its way, never back; a table order is never 'on the way'", async () => {
  const placed = await atTable([{ dishId: burger.id, quantity: 1, choiceIds: [choice("Regular")] }]);
  const [[{ id }]] = await pool.query("SELECT id FROM orders WHERE visitor_key = ?", [placed.body.key]);
  const accepted = await move(id, "accepted", waiter.token);
  assert.equal(accepted.status, 200);
  assert.ok(accepted.body.order.estimatedReadyAt);
  assert.deepEqual(accepted.body.nextSteps, ["preparing", "ready", "completed"]);
  assert.equal((await move(id, "on_the_way", waiter.token)).status, 400);
  // steps may be skipped, not undone
  assert.equal((await move(id, "ready", waiter.token)).status, 200);
  assert.equal((await move(id, "preparing", waiter.token)).status, 409);
  const done = await move(id, "completed", waiter.token, "Enjoy!");
  assert.equal(done.status, 200);
  const seen = await api("GET", `/public/orders/${placed.body.key}`);
  assert.equal(seen.body.order.statusLabel, "Served. Enjoy your meal!");
  assert.ok(seen.body.order.steps.every((s) => s.done));
  // the comment reached the customer as a message
  assert.equal(seen.body.messages.at(-1).comment, "Enjoy!");
  assert.equal((await move(id, "cancelled", waiter.token, "Mistake")).status, 409);
});

test("a delivery goes with a rider of its branch; it is paid to them; refunds are head office's", async () => {
  const placed = await order({ mode: "delivery", branchId: branch.id, name: "Ana", phone: "0788123456", address: "KG 11 Ave", ...NEAR, items: [{ dishId: soda.id, quantity: 4 }] });
  const [[{ id }]] = await pool.query("SELECT id FROM orders WHERE visitor_key = ?", [placed.body.key]);
  await move(id, "ready", waiter.token);
  assert.equal((await move(id, "on_the_way", waiter.token)).status, 409);
  assert.equal((await api("PUT", `/admin/orders/${id}/rider`, { token: waiter.token, body: { userId: otherStaff.id } })).status, 400);
  assert.equal((await api("PUT", `/admin/orders/${id}/rider`, { token: waiter.token, body: { userId: rider.id } })).status, 200);
  assert.equal((await move(id, "on_the_way", waiter.token)).status, 200);
  const seen = await api("GET", `/public/orders/${placed.body.key}`);
  assert.equal(seen.body.order.rider.name, "Rider");
  // the rider sees it as theirs
  assert.equal((await board(rider.token, "?rider=me&status=on_the_way")).body.orders.length, 1);
  assert.equal((await move(id, "completed", rider.token)).status, 200);
  const paid = await api("PUT", `/admin/orders/${id}/payment`, { token: rider.token, body: { status: "paid" } });
  assert.equal(paid.body.order.paymentStatus, "paid");
  assert.equal((await api("PUT", `/admin/orders/${id}/payment`, { token: waiter.token, body: { status: "refunded" } })).status, 403);
  assert.equal((await api("PUT", `/admin/orders/${id}/payment`, { token: admin.token, body: { status: "refunded" } })).status, 200);
});

test("staff notes stay among staff; a reply reaches the customer; a cancellation needs a reason", async () => {
  const placed = await atTable([{ dishId: soda.id, quantity: 1 }]);
  const [[{ id }]] = await pool.query("SELECT id FROM orders WHERE visitor_key = ?", [placed.body.key]);
  await api("POST", `/admin/orders/${id}/updates`, { token: waiter.token, body: { comment: "Customer looks in a hurry" } });
  await api("POST", `/admin/orders/${id}/updates`, { token: waiter.token, body: { comment: "Coming in 5 minutes", reply: true } });
  const seen = await api("GET", `/public/orders/${placed.body.key}`);
  assert.deepEqual(seen.body.messages.map((m) => m.comment), ["Coming in 5 minutes"]);
  assert.equal(seen.body.messages[0].author, "Kimironko");
  assert.equal((await move(id, "cancelled", waiter.token)).status, 400);
  const cancelled = await move(id, "cancelled", waiter.token, "The kitchen ran out of soda");
  assert.equal(cancelled.status, 200);
  assert.equal((await api("GET", `/public/orders/${placed.body.key}`)).body.order.cancelReason, "The kitchen ran out of soda");
});

test("branch staff read their own branch's tables and QR codes, not another branch's", async () => {
  const own = await api("GET", `/admin/branches/${branch.id}`, { token: waiter.token });
  assert.equal(own.status, 200);
  assert.ok(own.body.tables.some((t) => t.qrKey === tableKey));
  assert.equal((await api("GET", `/admin/branches/${branch.id}`, { token: otherStaff.token })).status, 404);
  assert.equal((await api("GET", `/admin/branches/${otherBranch.id}`, { token: admin.token })).status, 200);
});
