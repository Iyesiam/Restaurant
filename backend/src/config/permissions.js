// The permission catalog. This file is the single source of truth: the server
// copies it into the `permissions` table when it starts, routes reference the
// constants in P, and the UI can only assign these to roles, never edit them.
//
// Who may ever hold a permission is part of the catalog: `tiers` lists the
// staff levels it belongs to ("admin", "agent"); `own: true` marks the
// self-service permissions of customers, which only ever act on the holder's
// own records. A role can only be given permissions of its own tier, so the
// modules stay tied to the people who run them, whatever is changed in the UI.
const ADMIN = ["admin"];
const STAFF = ["admin", "agent"];

export const PERMISSIONS = [
  // Access control: accounts and roles (head office)
  { name: "view_users", module: "users", tiers: ADMIN, description: "View every account, staff included" },
  { name: "manage_users", module: "users", tiers: ADMIN, description: "Create, edit, suspend and delete accounts below your level, and put staff in a branch" },
  { name: "view_roles", module: "roles", tiers: ADMIN, description: "View roles and the permission catalog" },
  { name: "manage_roles", module: "roles", tiers: ADMIN, description: "Create and edit roles below your level and set their permissions" },

  // Customers: people with an account (staff look them up while serving an order)
  { name: "view_customers", module: "customers", tiers: STAFF, description: "View customers' accounts and their orders" },

  // Orders: anyone orders; each branch's staff work its orders; head office works every branch
  { name: "place_orders", module: "orders", own: true, description: "Order and follow your orders from your account" },
  { name: "work_orders", module: "orders", tiers: STAFF, description: "Work your branch's orders: accept, prepare, mark ready, serve, deliver, take payment, add notes" },
  { name: "manage_orders", module: "orders", tiers: ADMIN, description: "Work every branch's orders, cancel any order and mark refunds" },

  // The menu and the branches
  { name: "manage_availability", module: "menu", tiers: STAFF, description: "Mark dishes sold out or back on at your branch" },
  { name: "manage_menu", module: "menu", tiers: ADMIN, description: "Create and edit categories, dishes, their options, photos and prices, and each branch's menu" },
  { name: "manage_branches", module: "branches", tiers: ADMIN, description: "Create and edit branches, their opening hours, delivery area and tables" },

  // Currencies customers can see prices in (the menu and orders stay in RWF)
  { name: "view_exchange_rates", module: "currencies", tiers: ADMIN, description: "See the exchange rates customers' prices are shown at" },
  { name: "manage_exchange_rates", module: "currencies", tiers: ADMIN, description: "Add currencies, update their exchange rates, and choose which customers can switch to" },

  { name: "view_statistics", module: "statistics", tiers: ADMIN, description: "View the dashboards, sales and exports" },
  { name: "view_audit_logs", module: "system", tiers: ADMIN, description: "View the audit log" },
];

// P.MANAGE_USERS === "manage_users"
export const P = Object.freeze(Object.fromEntries(PERMISSIONS.map((p) => [p.name.toUpperCase(), p.name])));

export const PERMISSION_NAMES = new Set(PERMISSIONS.map((p) => p.name));

const OWN_PERMISSIONS = new Set(PERMISSIONS.filter((p) => p.own).map((p) => p.name));

/** Permissions that grant power over other people's data. */
export function staffPermissions(names) {
  return names.filter((name) => !OWN_PERMISSIONS.has(name));
}

export const ROLE = Object.freeze({
  SUPER_ADMIN: "super_admin",
  ADMIN: "admin",
  // branch staff: waiters, kitchen, cashiers, riders (the "agent" tier)
  AGENT: "staff",
  // people with an account to order and follow their orders
  CUSTOMER: "customer",
});

// ── Tiers: who stands above whom ───────────────────────
// Every role belongs to a tier. Someone can only create, edit or act on
// accounts and roles of a lower tier, and grant roles of a lower tier:
// the super admin makes admins, admins make agents and customers.
export const TIER = Object.freeze({ SUPER: "super", ADMIN: "admin", AGENT: "agent", CUSTOMER: "customer" });
export const TIER_RANK = { [TIER.SUPER]: 3, [TIER.ADMIN]: 2, [TIER.AGENT]: 1, [TIER.CUSTOMER]: 0 };
/** Tiers a custom role may have (super and customer belong to system roles only). */
export const CUSTOM_ROLE_TIERS = [TIER.ADMIN, TIER.AGENT];

/** Whether a role of `tier` may hold this permission. */
export function permissionFitsTier(permissionName, tier) {
  const permission = PERMISSIONS.find((p) => p.name === permissionName);
  if (!permission) return false;
  if (tier === TIER.SUPER) return true;
  if (tier === TIER.CUSTOMER) return !!permission.own;
  return !permission.own && permission.tiers.includes(tier);
}

// Seeded with is_system = 1. Each permission listed here is given to the role
// once (tracked in role_default_grants); after that admins adjust roles in the
// UI and a removed default stays removed. super_admin always holds everything.
export const SYSTEM_ROLES = [
  {
    name: ROLE.SUPER_ADMIN,
    tier: TIER.SUPER,
    description: "The owner: above everyone, holds everything, invisible to other staff",
    permissions: PERMISSIONS.map((p) => p.name),
  },
  {
    name: ROLE.ADMIN,
    tier: TIER.ADMIN,
    description: "Head office: every branch, the menu, staff, statistics",
    permissions: PERMISSIONS.filter((p) => p.tiers?.includes(TIER.ADMIN)).map((p) => p.name),
  },
  {
    name: ROLE.AGENT,
    tier: TIER.AGENT,
    description: "Branch staff: works the orders of their branch and marks dishes sold out",
    permissions: [P.VIEW_CUSTOMERS, P.WORK_ORDERS, P.MANAGE_AVAILABILITY],
  },
  {
    name: ROLE.CUSTOMER,
    tier: TIER.CUSTOMER,
    description: "Customer: signed up to order and follow their orders",
    permissions: [P.PLACE_ORDERS],
  },
];

// Every system role's defaults must fit its tier; a mistake here fails at startup
for (const role of SYSTEM_ROLES) {
  const misfit = role.permissions.filter((name) => !permissionFitsTier(name, role.tier));
  if (misfit.length) throw new Error(`System role ${role.name} lists permissions outside its tier: ${misfit.join(", ")}`);
}
