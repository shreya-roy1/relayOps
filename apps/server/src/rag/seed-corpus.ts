import type { RagDocumentInput } from './rag.types';

export const SEED_SUPPLY_CHAIN_CORPUS: RagDocumentInput[] = [
  {
    id: 'rfq-vendor-comparison-q4',
    title: 'RFQ-2026-884 Q4 Vendor Comparison & Landed Cost Matrix',
    category: 'Procurement / RFQ',
    content: `RFQ-2026-884 covers Q4 strategic sourcing for three critical SKUs: SNS-TEMP-400 (Calibrated Cold-Chain Temp Sensor), VALVE-IND-22 (Stainless Cryo Check Valve), and PKG-COLD-08 (Phase-Change Insulated Shipper).

1. Apex Components (USA - Ohio)
- SNS-TEMP-400: Unit price $42.50, MOQ 100 units, lead time 10 days, USMCA tariff 0%, historical defect rate 0.4%.
- VALVE-IND-22: Unit price $68.00, MOQ 50 units, lead time 14 days, tariff 0%, defect rate 0.6%.
- PKG-COLD-08: Unit price $19.20, MOQ 250 units, lead time 7 days, tariff 0%, defect rate 0.3%.
- Payment terms: Net 45. Domestic ground freight averages $1.40/unit.

2. ShenZhen MicroTech (China - Guangdong)
- SNS-TEMP-400: Unit price $29.80, MOQ 500 units, lead time 32 days (ocean), Section 301 import tariff 25%, historical defect rate 2.8%.
- VALVE-IND-22: Unit price $49.00, MOQ 300 units, lead time 35 days, tariff 25%, defect rate 3.1%.
- PKG-COLD-08: Unit price $12.50, MOQ 1,000 units, lead time 28 days, tariff 15%, defect rate 1.9%.
- Payment terms: 30% deposit, Net 30 on BL. Ocean freight averages $2.10/unit; expedited air freight adds $6.80/unit.

3. Bharat Precision Electronics (India - Pune)
- SNS-TEMP-400: Unit price $34.00, MOQ 250 units, lead time 21 days, MFN import tariff 6.5%, historical defect rate 1.1%.
- VALVE-IND-22: Unit price $55.50, MOQ 150 units, lead time 24 days, tariff 6.5%, defect rate 1.4%.
- PKG-COLD-08: Unit price $14.80, MOQ 500 units, lead time 18 days, tariff 5%, defect rate 0.9%.
- Payment terms: Net 60. Ocean freight averages $2.40/unit; air freight adds $5.90/unit.

Procurement Award Recommendation: For urgent replenishment (<14 days of supply), Apex Components is preferred despite higher EXW price because zero tariff and 0.4% defect rate keep total landed cost competitive. For planned quarterly restocking, Bharat Precision Electronics offers the lowest defect-adjusted landed cost on SNS-TEMP-400.`,
  },
  {
    id: 'freight-and-sla-policy',
    title: 'Global Freight Authorization & Supplier SLA Policy',
    category: 'Logistics & SLA',
    content: `1. Ocean vs. Air Freight Authorization Rules
- Standard replenishment must default to Ocean FCL/LCL or domestic ground freight.
- Expedited Air Freight requires formal authorization:
  * Buyer / Planner can self-approve Air Freight only when expedited surcharge is <= $2,500 AND days-of-supply (DoS) is below 10 days.
  * Procurement Manager approval is required for Air Freight surcharges between $2,501 and $10,000, or when freight exceeds 15% of PO merchandise value.
  * VP of Supply Chain sign-off is mandatory for any Air Freight request > $10,000 or charter bookings.
- Emergency stockout override: If DoS <= 5 days on a Tier-1 critical SKU (such as SNS-TEMP-400 or PKG-COLD-08), automatic emergency air-split is permitted for 30% of the order while 70% ships via ocean.

2. Supplier OTIF Targets & Late Delivery Penalties
- On-Time In-Full (OTIF) contractual targets: Tier-1 strategic suppliers must maintain >= 96.5% OTIF; Tier-2 suppliers must maintain >= 93.0% OTIF measured on a rolling 90-day window.
- Late delivery liquidated damages: 1.5% of delayed PO line value per full week late after a 2-business-day grace period, capped at 10% of PO value.
- Chronic SLA breach: Two consecutive quarters below 90% OTIF triggers a mandatory Supplier Corrective Action Request (SCAR) and 25% volume reallocation.

3. Safety Stock & Reorder Point Formula
- Dynamic Safety Stock formula for variable demand and lead time:
  Safety Stock = Z * sqrt(L * sigma_d^2 + D_avg^2 * sigma_L^2)
  where Z = 1.65 for 95% cycle service level (Tier-2) or Z = 2.05 for 98% service level (Tier-1 cold-chain SKUs), L = average lead time in days, sigma_d = daily demand standard deviation, D_avg = average daily demand, and sigma_L = lead-time standard deviation in days.
- Reorder Point (ROP) = (D_avg * L) + Safety Stock.`,
  },
  {
    id: 'invoice-discrepancy-sop',
    title: '3-Way PO / GRN / Invoice Matching & Discrepancy SOP',
    category: 'Finance & AP Ops',
    content: `All supplier invoices must pass automated 3-way matching against the Purchase Order (PO) and Goods Receipt Note (GRN) before payment release.

1. Automated Matching Tolerances
- Unit Price Variance: +/- 2.0% of PO unit price OR $250 maximum line variance (whichever is lower). Any price increase without a signed PO Amendment is placed on Hold Code P1.
- Quantity Variance: +/- 3.0% of GRN received quantity OR 5 units (whichever is lower) for bulk/consumable items. Serialized electronics (SNS-TEMP-400) have 0% over-shipment tolerance. Short shipments trigger Hold Code Q1.
- Freight & Tax Variance: +/- $50.00 against quoted incoterm schedule. Unapproved accessorial charges (demurrage, detention, liftgate) trigger Hold Code F1.

2. Discrepancy Escalation Paths
- Level 1 (Within tolerance): Auto-approved by ERP matching engine; scheduled for payment per Net terms.
- Level 2 (Variance > tolerance up to $2,500): Routed to Accounts Payable (AP) Specialist and Assigned Buyer. Buyer has 3 business days to issue a PO revision or request a Supplier Credit Memo.
- Level 3 (Variance $2,501 to $15,000, or repeat vendor billing errors >= 3 in 30 days): Escalated to Category Manager and Finance Operations Lead; vendor payment hold applied to disputed line only (partial pay undisputed lines).
- Level 4 (Variance > $15,000 or suspected duplicate/fraudulent billing): Immediate full vendor account freeze and escalation to Corporate Controller and Internal Audit.`,
  },
  {
    id: 'cold-chain-risk-playbook',
    title: 'Cold-Chain Excursion & Carrier Failover Risk Playbook',
    category: 'Quality & Cold Chain',
    content: `Biologics, diagnostic reagents, and temperature-sensitive electronics (SNS-TEMP-400, PKG-COLD-08) must be maintained strictly within the 2°C to 8°C (35.6°F to 46.4°F) validated thermal envelope from origin dock to receiving warehouse.

1. Temperature Excursion Thresholds & Actions
- Minor Excursion (8.1°C to 10.0°C for <= 45 minutes, or 0.5°C to 1.9°C for <= 30 minutes):
  * Place lot on QA Quarantine Hold (Status: Q-HOLD) upon GRN scan.
  * Download calibrated logger CSV from SNS-TEMP-400 within 2 hours of arrival.
  * Quality Engineering performs Mean Kinetic Temperature (MKT) & stability check; release within 24 hours if MKT <= 8.0°C.
- Major Excursion (> 10.0°C for any duration, < 0.0°C freezing event, or > 45 minutes above 8.0°C):
  * Immediate Batch Rejection at dock; do not commingle with warehouse stock.
  * Issue formal Non-Conformance Report (NCR) and CAPA to carrier and supplier within 4 hours.
  * Trigger emergency replacement PO using pre-approved backup vendor (Apex Components for domestic 7-10 day turnaround).

2. Backup Carrier Failover Triggers
- Primary cold-chain carrier is placed on probation and backup carrier (CoolRoute Express for ground, AeroCold Logistics for air) is automatically activated when:
  * Rolling 30-day thermal compliance drops below 98.0%, OR
  * Carrier experiences >= 2 major excursions within any 30-day window, OR
  * Carrier OTIF falls below 92.0% for two consecutive weeks.
- Dual-lane mandate: No single cold-chain carrier may hold > 70% of monthly refrigerated lane volume.`,
  },
];
