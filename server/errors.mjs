// Public messages are exact, reviewed constants; never expose arbitrary exception text.
export class AppError extends Error {
  constructor(message,{status=400,code="BAD_REQUEST"}={}) { super(message); this.name="AppError"; this.status=status; this.code=code; }
}
const actionMessages = new Set([
  "Merchant is not approved for the commercial pilot.",
  "Keep the cancellation reason under 500 characters.",
  "Choose a valid cancellation reason.",
  "A merchant with this name already exists.",
  "Add a review note for the merchant.",
  "Add your name, mobile number and email.",
  "An option has an invalid price.",
  "Area is required.",
  "Cancellation reason is required.",
  "Check the merchant application details.",
  "Check the store details.",
  "Check your contact details.",
  "Choose Amazing, Good or Average.",
  "Choose a manual outcome.",
  "Choose a pickup spot and an item.",
  "Choose a valid date range.",
  "Choose a valid review decision.",
  "Choose each option once.",
  "Choose how the customer paid.",
  "Choose only one per preference group.",
  "Choose your PayFast account type.",
  "Complete your account details before ordering.",
  "Contact name is required.",
  "Customer access required.",
  "Email is required.",
  "Enter a receipt or transaction reference for the external refund.",
  "Enter the eight-digit PayFast Merchant ID.",
  "Finish the quality checks, pickup address and menu, and clear any quality intervention before activating.",
  "GoodKota admin access required.",
  "Handover note is required.",
  "Invalid case status.",
  "Invalid merchant status.",
  "Invalid quality status.",
  "Keep the external reference under 100 characters.",
  "Keep the payment reference under 100 characters.",
  "Keep the refund reason under 500 characters.",
  "Keep the review note under 500 characters.",
  "Keep the support request brief.",
  "Menu changed. Review your cart before ordering.",
  "Menu item ID is already in use.",
  "Menu item unavailable.",
  "Merchant access unavailable.",
  "Merchant not found.",
  "Message is required.",
  "No PayFast account submitted for this spot.",
  "Notification unavailable.",
  "One of your choices is unavailable.",
  "Only a previous order from this spot can be reviewed for a refund.",
  "Order reference is invalid.",
  "Order unavailable.",
  "Phone number is required.",
  "Pickup address is required.",
  "Prep time must be between 1 and 180 minutes.",
  "Reason is required.",
  "Refund reason is required.",
  "Review note is required.",
  "Review the menu item and choices.",
  "Review your cart before ordering.",
  "Send JSON.",
  "Setup request is too large.",
  "Sign in to continue.",
  "Spot unavailable.",
  "Store availability cannot change.",
  "Subject is required.",
  "That PayFast Merchant ID is already used by another spot.",
  "That order is too large. Remove some items and try again.",
  "This application has already been handled.",
  "This order already has a refund review.",
  "This order can no longer be cancelled. Contact the spot directly.",
  "This order cannot move to that status.",
  "This order has already been rated.",
  "This order has no valid amount to review.",
  "This refund request is not awaiting review.",
  "This spot is not taking orders right now.",
  "This spot is very busy right now. Try again shortly.",
  "This store is not assigned to your account.",
  "Too many orders in the last hour. Try again later.",
  "Trading name is required.",
  "Unknown application decision.",
  "Unsupported action.",
  "Verify your email to continue.",
  "You already have an open order at this spot.",
  "You can rate an order after collection.",
  "You have too many open orders. Collect or cancel one first."
]);
const limitMessages = new Set([
  "You have too many open orders. Collect or cancel one first.",
  "Too many orders in the last hour. Try again later.",
  "This spot is very busy right now. Try again shortly."
]);
const authMessages = new Map([
  [
    "Enter a valid email and a password of at least 12 characters.",
    {
      "status": 400,
      "code": "BAD_REQUEST",
      "message": "Enter a valid email and a password of at least 12 characters."
    }
  ],
  [
    "That email already has an account.",
    {
      "status": 400,
      "code": "BAD_REQUEST",
      "message": "That email already has an account."
    }
  ],
  [
    "Choose a valid merchant and email.",
    {
      "status": 400,
      "code": "BAD_REQUEST",
      "message": "Choose a valid merchant and email."
    }
  ],
  [
    "Check your email, invite code and password.",
    {
      "status": 400,
      "code": "BAD_REQUEST",
      "message": "Check your email, invite code and password."
    }
  ],
  [
    "Verification link is invalid or expired.",
    {
      "status": 400,
      "code": "BAD_REQUEST",
      "message": "Verification link is invalid or expired."
    }
  ],
  [
    "MFA challenge expired. Sign in again.",
    {
      "status": 400,
      "code": "BAD_REQUEST",
      "message": "MFA challenge expired. Sign in again."
    }
  ],
  [
    "Incorrect code. Check your authenticator and try again.",
    {
      "status": 400,
      "code": "BAD_REQUEST",
      "message": "Incorrect code. Check your authenticator and try again."
    }
  ],
  [
    "MFA is already enrolled.",
    {
      "status": 400,
      "code": "BAD_REQUEST",
      "message": "MFA is already enrolled."
    }
  ],
  [
    "Account already has access.",
    {
      "status": 400,
      "code": "BAD_REQUEST",
      "message": "Account already has access."
    }
  ],
  [
    "Verify your email before activating merchant access.",
    {
      "status": 400,
      "code": "BAD_REQUEST",
      "message": "Verify your email before activating merchant access."
    }
  ],
  [
    "Sign in with the invited email and enter the code.",
    {
      "status": 400,
      "code": "BAD_REQUEST",
      "message": "Sign in with the invited email and enter the code."
    }
  ],
  [
    "Email or password is incorrect.",
    {
      "status": 401,
      "code": "AUTH_REQUIRED",
      "message": "Email or password is incorrect."
    }
  ],
  [
    "Invite is invalid or expired.",
    {
      "status": 401,
      "code": "AUTH_REQUIRED",
      "message": "Invite is invalid or expired."
    }
  ],
  [
    "Invalid sign-in token.",
    {
      "status": 401,
      "code": "AUTH_REQUIRED",
      "message": "Invalid sign-in token."
    }
  ],
  [
    "Sign in again to continue.",
    {
      "status": 401,
      "code": "AUTH_REQUIRED",
      "message": "Sign in again to continue."
    }
  ],
  [
    "Sign in to continue.",
    {
      "status": 401,
      "code": "AUTH_REQUIRED",
      "message": "Sign in to continue."
    }
  ],
  [
    "Account unavailable.",
    {
      "status": 401,
      "code": "AUTH_REQUIRED",
      "message": "Account unavailable."
    }
  ],
  [
    "Pilot access is limited to invited testers.",
    {
      "status": 403,
      "code": "FORBIDDEN",
      "message": "Pilot access is limited to invited testers."
    }
  ],
  [
    "Not authorised.",
    {
      "status": 403,
      "code": "FORBIDDEN",
      "message": "Not authorised."
    }
  ],
  [
    "Too many attempts. Try again later.",
    {
      "status": 429,
      "code": "RATE_LIMIT",
      "message": "Too many attempts. Try again later."
    }
  ],
  [
    "Too many requests. Try again in a minute.",
    {
      "status": 429,
      "code": "RATE_LIMIT",
      "message": "Too many requests. Try again in a minute."
    }
  ],
  [
    "Email delivery is not configured.",
    {
      "status": 503,
      "code": "EMAIL_UNAVAILABLE",
      "message": "Email delivery is not configured."
    }
  ],
  [
    "Email delivery is not configured for resends.",
    {
      "status": 503,
      "code": "EMAIL_UNAVAILABLE",
      "message": "Email delivery is not configured for resends."
    }
  ],
  [
    "Email delivery requires an HTTPS public origin.",
    {
      "status": 503,
      "code": "EMAIL_UNAVAILABLE",
      "message": "Email delivery requires an HTTPS public origin."
    }
  ],
  [
    "Email could not be sent. Try again later.",
    {
      "status": 503,
      "code": "EMAIL_UNAVAILABLE",
      "message": "Email could not be sent. Try again later."
    }
  ]
]);
const unknown = () => ({status:500,code:"INTERNAL_ERROR",message:"Request could not be completed. Try again later."});
const invalidJson = () => ({status:400,code:"BAD_REQUEST",message:"Check the form and try again."});
export const httpError = error => {
  const message = error?.message;
  if (message === "Order intent already used for different items.") return {status:409,code:"INTENT_CONFLICT",message};
  if (message === "Checkout account changed. Sign in again.") return {status:401,code:"AUTH_REQUIRED",message};
  if (error instanceof SyntaxError || message === "Send JSON." || message === "Setup request is too large.") return invalidJson();
  if (limitMessages.has(message)) return {status:429,code:"ORDER_LIMIT",message};
  if (actionMessages.has(message)) return {status:400,code:"BAD_REQUEST",message};
  return unknown();
};
export const authHttpError = error => {
  const message = error?.message;
  if (error instanceof SyntaxError || message === "Send JSON." || message === "Setup request is too large.") return invalidJson();
  if (authMessages.has(message)) return {...authMessages.get(message)};
  if (["auth/id-token-expired","auth/id-token-revoked","auth/invalid-id-token","auth/argument-error","auth/user-disabled","auth/user-not-found"].includes(error?.code)) return {status:401,code:"AUTH_REQUIRED",message:"Sign in again to continue."};
  return unknown();
};
