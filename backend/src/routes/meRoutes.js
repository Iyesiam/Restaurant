import express from "express";
import * as pub from "../controllers/publicController.js";
import { authenticate, requirePermission } from "../middleware/authMiddleware.js";
import { P } from "../config/permissions.js";
import { asyncHandler } from "../utils/http.js";

// Mounted at /me: a signed-in customer's own orders
const router = express.Router();
router.use(authenticate);

router.get("/orders", requirePermission(P.PLACE_ORDERS), asyncHandler(pub.mine));

export default router;
