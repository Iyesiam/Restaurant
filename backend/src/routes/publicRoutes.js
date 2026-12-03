import express from "express";
import rateLimit from "express-rate-limit";
import * as pub from "../controllers/publicController.js";
import { env } from "../config/env.js";
import { identifyIfSignedIn } from "../middleware/authMiddleware.js";
import { asyncHandler } from "../utils/http.js";

// Mounted at /public: the menus and ordering, with or without an account. An
// order's private link opens that order only. Rate limits per IP address keep
// robots and floods out.
const router = express.Router();

const limiter = (limit, what) =>
  rateLimit({
    windowMs: 60 * 60 * 1000,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: `Too many ${what} from your connection. Try again in an hour, or call the branch.` },
  });
const orderLimiter = limiter(env.orderRateLimit, "orders or lookups");
const conversationLimiter = limiter(env.conversationRateLimit, "messages");

router.get("/currencies", asyncHandler(pub.currencies));
router.get("/branches", asyncHandler(pub.branches));
router.get("/highlights", asyncHandler(pub.highlights));
router.get("/branches/:slug", asyncHandler(pub.branchWithMenu));
router.get("/tables/:qrKey", asyncHandler(pub.table));
// someone signed in has the order in their account too
router.post("/orders", orderLimiter, identifyIfSignedIn, asyncHandler(pub.create));
router.post("/orders/find", orderLimiter, asyncHandler(pub.find));
router.get("/orders/:key", asyncHandler(pub.show));
router.post("/orders/:key/cancel", conversationLimiter, asyncHandler(pub.cancel));
router.post("/orders/:key/messages", conversationLimiter, asyncHandler(pub.message));

export default router;
