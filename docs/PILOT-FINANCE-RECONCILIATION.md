# O01 / S06 — Restricted pilot finance reconciliation

Status: draft for finance and owner acceptance. Not an invoice or a payment integration.

## Procedure

1. Merchant collects payment using existing cash/POS method and marks collection only after physical handover. GoodKota's placed/collected order values are not verified payment or commission.
2. Named finance verifier checks the order ID, merchant, fulfilment status and eligible amount against the merchant's actual receipt or restricted cash evidence. Enter one collection record per order, and a separate linked refund record per externally verified refund. Use stable pseudonymous staff verifier IDs and opaque receipt references (not card numbers, contact details, bank details or Firebase UIDs).
3. Keep the complete historical ledger, including earlier periods, in an access-restricted finance location with version history and backup. Never commit real ledger data to GitHub or the public Hosting folder. Run the script locally on the restricted ledger. Keep the output and underlying receipts private.
4. Run node scripts/pilot-reconciliation.mjs INPUT.json YYYY-MM-DD YYYY-MM-DD OUTPUT.json. Dates are SAST business dates entered by finance, inclusive. Output is a draft review, not an invoice. Review all holds and reconcile every proposed posting with evidence and previous approved settlements; never issue the same posting twice. A hold involving a previously settled order requires an explicit finance correction review, not deletion or silent reversal.
5. Independent second reviewer approves the period and resolves exceptions before any invoice. Record period, input/output hashes, signed approval and invoice references in the restricted finance record. No automatic invoicing or money movement.

## Input schema

JSON array, one row per collection or linked refund event. Fields only: orderId, merchantId, status (new/accepted/ready/completed/cancelled), eligible (false for test fixtures), kind (collection/refund), date (YYYY-MM-DD SAST), receiptRef, amountCents (nonnegative integer eligible amount), verifiedBy, verification (verified/unverified/disputed), eventId (unique immutable reference). Use empty receiptRef and verifiedBy for unverified placeholders; no free text or personal data. A cancelled/no-show order is not a collection; unexpected verified payment is held for review. For an order with multiple rows, use the same current terminal status and eligibility.

## Proposed calculation (not approved policy)

5% of eligible net cents per order, rounded half up to a cent. Refund commission is the difference between the previously calculated and revised per-order commission. Example R80 collected = R4; R20 verified refund = -R1 adjustment; remaining commission R3. Inputs must contain the complete history through the period end. Duplicate receipt/event references, missing evidence, disputes and invalid refund amounts are held. The standalone ledger calculator does not prove receipts authentic, derive eligible amounts, enforce that historical postings were already invoiced, or establish actual handover dates (its input has no lifecycle timestamps). Before approving any closeout, cross-check every proposed order and posting against the frozen O04 scorecard and restricted handover evidence. O04 supplies validated handover dates for reconciliation and holds receipts dated before the handover day with collection_before_handover, including historical receipts underlying later refund postings. A standalone draft is not authoritative where this cross-check finds a discrepancy; resolve all holds before approval.

Owner/finance approval still required: eligibility basis (VAT, tips, discounts, refunds and fees), SAST cut-off, rounding rule, settlement frequency and merchant agreement, evidence retention, staff access and approval responsibilities. Independent synthetic reconciliation and restricted real-world staging rehearsal are required. O04 scorecard is separate; no customer export is enabled.
