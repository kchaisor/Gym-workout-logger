import { describe, expect, it } from 'vitest';
import { niceTicks } from './LineChart';

describe('niceTicks', () => {
  it('covers the data in round steps', () => {
    expect(niceTicks(90, 100)).toEqual([90, 95, 100]);
    expect(niceTicks(11, 12)).toEqual([11, 12]);
  });

  it('centres a lift that has not changed', () => {
    expect(niceTicks(12, 12)).toEqual([11, 12, 13]);
    expect(niceTicks(60, 60)).toEqual([55, 60, 65]);
  });
});
