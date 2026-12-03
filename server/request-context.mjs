import { randomUUID } from "node:crypto";
export const requestIdFor = () => randomUUID();
const knownRoutes = new Set(["/api/actions","/api/checkout/status","/api/admin/customers","/api/notifications/order-ready","/api/auth/session","/api/auth/exchange","/api/auth/logout","/api/auth/login","/api/auth/mfa/setup","/api/auth/mfa/complete","/api/auth/verify-email","/api/auth/resend-verification","/api/auth/register","/api/auth/claim","/api/auth/invite","/api/data","/api/admin/payfast/config","/api/admin/payfast/status"]);
const safeCodes = new Set(["BAD_REQUEST","AUTH_REQUIRED","FORBIDDEN","RATE_LIMIT","ORDER_LIMIT","INTENT_CONFLICT","EMAIL_UNAVAILABLE","INTERNAL_ERROR"]);
export const logRequestError = ({requestId,path,code}) => {
  console.error(JSON.stringify({level:"error",event:"http_request_failed",requestId:/^[a-f0-9-]{36}$/.test(requestId || "") ? requestId : randomUUID(),path:knownRoutes.has(path) ? path : "other",code:safeCodes.has(code) ? code : "INTERNAL_ERROR",at:new Date().toISOString()}));
};
