import { FLOW, orderUpdates } from "../db/orders.js";

// What the customer sees of an order, on its private link or in their
// account: where it stands in plain words, the steps, what they ordered, and
// the messages meant for them; never staff's notes or full names.

const STATUS_WORDS = {
  placed: () => "Sent: waiting for the restaurant to accept it",
  accepted: () => "Accepted: it is in the kitchen's queue",
  preparing: () => "Being prepared",
  ready: (mode) => (mode === "dine_in" ? "Ready: coming to your table" : mode === "pickup" ? "Ready to collect" : "Ready: waiting for the rider"),
  on_the_way: () => "On the way to you",
  completed: (mode) => (mode === "dine_in" ? "Served. Enjoy your meal!" : mode === "pickup" ? "Collected. Enjoy your meal!" : "Delivered. Enjoy your meal!"),
  cancelled: () => "Cancelled",
};

const STEP_WORDS = {
  placed: "Sent",
  accepted: "Accepted",
  preparing: "Being prepared",
  ready: { dine_in: "Ready", pickup: "Ready to collect", delivery: "Ready" },
  on_the_way: "On the way",
  completed: { dine_in: "Served", pickup: "Collected", delivery: "Delivered" },
};

export const statusInWords = (status, mode) => STATUS_WORDS[status](mode);

/** The steps of the order's way, each done or not, with when it happened when known. */
function steps(order) {
  const flow = FLOW[order.mode];
  const at = { placed: order.createdAt, accepted: order.acceptedAt, ready: order.readyAt, completed: order.completedAt };
  const reached = order.status === "cancelled" ? -1 : flow.indexOf(order.status);
  return flow.map((key, i) => ({
    key,
    label: typeof STEP_WORDS[key] === "string" ? STEP_WORDS[key] : STEP_WORDS[key][order.mode],
    done: i <= reached || (order.status === "cancelled" && key === "placed"),
    at: (i <= reached || key === "placed" ? at[key] : null) ?? null,
  }));
}

export function forCustomer(order) {
  const firstName = (name) => (name ? name.split(" ")[0] : null);
  return {
    reference: order.reference,
    mode: order.mode,
    status: order.status,
    statusLabel: statusInWords(order.status, order.mode),
    finished: order.status === "completed" || order.status === "cancelled",
    canCancel: order.status === "placed",
    cancelReason: order.status === "cancelled" ? order.cancelReason : null,
    steps: steps(order),
    branch: { id: order.branchId, name: order.branchName, slug: order.branchSlug, phone: order.branchPhone, address: order.branchAddress },
    tableLabel: order.tableLabel,
    scheduledFor: order.scheduledFor,
    estimatedReadyAt: order.estimatedReadyAt,
    items: order.items.map(({ id, dishId, ...item }) => item),
    note: order.note,
    subtotal: order.subtotal,
    deliveryFee: order.deliveryFee,
    total: order.total,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    deliveryAddress: order.deliveryAddress,
    // the rider's first name and phone, once the order is with them
    rider: order.status === "on_the_way" && order.riderName ? { name: firstName(order.riderName), phone: order.riderPhone } : null,
    contactName: order.customerName,
    hasPhone: !!order.customerPhone,
    createdAt: order.createdAt,
  };
}

/** The whole page's data for the customer: the order and the messages they may see. */
export async function customerPage(order) {
  const updates = await orderUpdates(order.id, { publicOnly: true });
  return {
    order: forCustomer(order),
    // a status change shows as a step; a message is anything someone wrote
    messages: updates
      .filter((u) => u.comment !== "")
      .map((u) => ({ id: u.id, mine: u.fromCustomer, author: u.fromCustomer ? "You" : order.branchName, comment: u.comment, createdAt: u.createdAt })),
  };
}
