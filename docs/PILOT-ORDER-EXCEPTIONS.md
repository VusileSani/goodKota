# O03 pilot order exception procedure (candidate)

- Customers can cancel before acceptance. Merchants and authorized administrators can cancel open orders. Ready orders require a specific no-show or post-ready cancellation reason and confirmation of non-collection. Completed orders are not rewritten as cancelled.
- Before declaring a no-show, follow the owner-approved waiting period and contact procedure. This period is not yet approved; no automatic timeout is enabled. Merchants record the reason and close the order only when non-collection is confirmed under that policy.
- The server records terminal time, actor, reason code and order ID. Cancelled orders release open-order limits and are excluded from placed-order value. Completed is a fulfilment status, not proof of payment.
- For actual refunds, keep original completed order and record an externally handled refund review with receipt reference. GoodKota does not move money. Finance must independently verify the collection/refund and link adjustments in the restricted ledger.
- Outstanding owner decisions: waiting period, contact attempts, dispute owner, customer-facing policy and finance settlement rules. Staging and independent acceptance required before pilot.
