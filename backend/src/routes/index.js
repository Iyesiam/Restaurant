import authRoutes from "./authRoutes.js";
import adminRoutes from "./adminRoutes.js";
import branchRoutes from "./branchRoutes.js";
import exchangeRateRoutes from "./exchangeRateRoutes.js";
import healthRoutes from "./healthRoutes.js";
import menuRoutes from "./menuRoutes.js";
import meRoutes from "./meRoutes.js";
import orderRoutes from "./orderRoutes.js";
import publicRoutes from "./publicRoutes.js";
import statisticsRoutes from "./statisticsRoutes.js";

export { authRoutes, healthRoutes, publicRoutes };

// Every router whose routes must each declare a permission (test/rbac.test.js
// checks this). The more specific paths come first, so each request is
// authenticated once.
export const guardedRouters = {
  "/me": meRoutes,
  "/admin/orders": orderRoutes,
  "/admin/branches": branchRoutes,
  "/admin/menu": menuRoutes,
  "/admin/exchange-rates": exchangeRateRoutes,
  "/admin/statistics": statisticsRoutes,
  "/admin": adminRoutes,
};
