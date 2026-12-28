import { describe, expect, it } from 'vitest';
import {
  chartYTicks,
  formatAnalyticsAxisValue,
  niceChartCeiling,
} from './AnalyticsCharts';

describe('analytics chart scale', () => {
  it('keeps euro cents on small axes instead of rounding €0.43 to €0', () => {
    expect(niceChartCeiling(0.43, 'money')).toBeGreaterThanOrEqual(0.43);
    expect(formatAnalyticsAxisValue(0.5, 'money', 'EUR')).toContain('0.50');
    expect(chartYTicks(0.43, 'money').some((tick) => tick > 0 && tick < 1)).toBe(true);
  });
});
