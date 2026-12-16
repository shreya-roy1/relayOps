import {
  calculateRfqLandedCost,
  checkInventoryAndLeadTimes,
} from './agent.tools';

describe('Supply Chain Agent Tools', () => {
  it('flags SNS-TEMP-400 as CRITICAL_STOCKOUT_RISK in ERP inventory', () => {
    const records = checkInventoryAndLeadTimes('SNS-TEMP-400');
    expect(records).toHaveLength(1);
    expect(records[0].sku).toBe('SNS-TEMP-400');
    expect(records[0].daysOfSupply).toBe(7);
    expect(records[0].status).toBe('CRITICAL_STOCKOUT_RISK');
  });

  it('computes tariff, freight, and defect-adjusted landed cost', () => {
    const result = calculateRfqLandedCost({
      sku: 'SNS-TEMP-400',
      quantity: 500,
      freightMode: 'ocean',
    });

    expect(result.comparisons).toHaveLength(3);
    expect(result.recommendedVendor).toBe('Bharat Precision Electronics');
    const bharat = result.comparisons[0];
    expect(bharat.moqMet).toBe(true);
    expect(bharat.defectAdjustedUnitCost).toBeGreaterThan(bharat.rawUnitLandedCost);
  });
});
