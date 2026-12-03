import { findUserById, getUserAccess, getUserStats, listUsers } from "../db/users.js";
import { listOrders, orderCountsFor, orderSummary } from "../db/orders.js";
import { isHiddenUser } from "../db/visibility.js";
import { P, TIER } from "../config/permissions.js";
import { HttpError } from "../utils/http.js";
import { USER_STATUSES, parseId, parsePaging, parseSearch } from "../utils/validate.js";

// ── Customers: people who signed up to order ──

// GET /admin/customers?search=&status=&sort=&order=&page=&limit=
export async function getCustomers(req, res) {
  const { status, sort, order } = req.query;
  if (status && !USER_STATUSES.includes(status)) throw new HttpError(400, "Invalid status");
  const result = await listUsers({ search: parseSearch(req.query.search), status, customersOnly: true, sort, order, ...parsePaging(req.query) });
  const counts = await orderCountsFor(result.users.map((u) => u.id));
  res.json({ ...result, users: result.users.map((u) => ({ ...u, orders: counts.get(u.id) ?? { total: 0, open: 0, spent: 0 } })) });
}

// GET /admin/customers/:id — the customer and their orders (staff see only their branch's)
export async function getCustomer(req, res) {
  const id = parseId(req.params.id, "customer id");
  const user = (await isHiddenUser(id)) ? null : await findUserById(id);
  if (!user || (await getUserAccess(id)).tier !== TIER.CUSTOMER) throw new HttpError(404, "Customer not found");
  const headOffice = req.user.permissions.includes(P.MANAGE_ORDERS);
  const orders = await listOrders({ customerId: id, branchId: headOffice ? undefined : (req.user.branchId ?? -1), sort: "newest", page: 1, limit: 100 });
  res.json({ customer: user, orders: orders.orders, orderTotal: orders.total });
}

// GET /admin/overview — the headline numbers (the full dashboards come with the statistics)
export async function getOverview(req, res) {
  const [summary, customers] = await Promise.all([orderSummary(), getUserStats({ customersOnly: true })]);
  res.json({ summary, customers });
}
