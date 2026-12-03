import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const required = [
  "index.html", "css/styles.css", "js/app.js", "js/core/store.js", "js/core/geo.js", "js/core/checkout.js", "js/core/operations.js", "js/core/feedback.js", "js/core/menu-choices.js", "js/core/payfast-onboarding.js", "js/views/payfast-setup.js", "js/views/admin-view.js", "js/data/seed.js", "server/server.mjs",
  "assets/goodkota-logo.png", "manifest.webmanifest", "service-worker.js", "README.md", "server/auth.mjs", "server/firebase-auth.mjs", "server/firebase-admin.mjs", "js/firebase-client.bundle.js", "server/state.mjs"
];
for (const file of required) {
  if (!fs.existsSync(path.join(root, file))) throw new Error(`Missing ${file}`);
}
const app = fs.readFileSync(path.join(root, "js/app.js"), "utf8");
const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
for (const phrase of ["Pickup queue", "checkoutForm", "directionsUrl", "buildPickupOrder", "openMerchantApplication"]) {
  if (!app.includes(phrase)) throw new Error(`App missing ${phrase}`);
}
if (!fs.readFileSync(path.join(root, "js/core/checkout.js"), "utf8").includes('paymentStatus: "unpaid"')) throw new Error("Payment boundary missing from order contract");
const admin = fs.readFileSync(path.join(root, "js/views/admin-view.js"), "utf8");
for (const phrase of ["Applications", "Quality", "Support", "Payments", "Order export is unavailable during the pilot", "reviewApplication", "setMerchantStatus"]) {
  if (!admin.includes(phrase)) throw new Error(`Admin workflow missing ${phrase}`);
}
if (/exportReport|createObjectURL|Export CSV/.test(admin)) throw new Error("Unsafe pilot order export returned");
if (!readme.includes("PayFast")) throw new Error("Payment boundary missing");
if (/Keep the MVP simple|What we are not building yet|directions intent recorded/.test(app)) throw new Error("Development copy leaked into UI");
if (/Under R60|data-filter=|Customisable/.test(app)) throw new Error("Removed discovery filters returned to the customer UI");
for (const phrase of ["auth-switch", "Create an account", "Saved once and reused for future pickup orders", "Enable device alerts"]) {
  if (!app.includes(phrase)) throw new Error(`v23.4 customer UX missing ${phrase}`);
}
if (!app.includes('readonly value="${esc(actor.email || details.email)}"')) throw new Error("Account email must be canonical/read-only");

console.log("GoodKota v23 static validation passed.");
