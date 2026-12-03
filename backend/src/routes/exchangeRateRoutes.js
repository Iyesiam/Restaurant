import express from "express";
import { getRates, putRate, removeRate } from "../controllers/exchangeRatesController.js";
import { authenticate, requireAnyPermission, requirePermission } from "../middleware/authMiddleware.js";
import { P } from "../config/permissions.js";
import { asyncHandler } from "../utils/http.js";

// Mounted at /admin/exchange-rates: the rates customers' prices are shown at
const router = express.Router();
router.use(authenticate);

router.get("/", requireAnyPermission(P.VIEW_EXCHANGE_RATES, P.MANAGE_EXCHANGE_RATES), asyncHandler(getRates));
router.put("/:code", requirePermission(P.MANAGE_EXCHANGE_RATES), asyncHandler(putRate));
router.delete("/:code", requirePermission(P.MANAGE_EXCHANGE_RATES), asyncHandler(removeRate));

export default router;
