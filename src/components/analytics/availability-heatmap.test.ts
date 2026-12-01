import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { AvailabilityHeatmap } from './availability-heatmap';

describe('AvailabilityHeatmap responsive week grid', () => {
  it('keeps a 99px minimum per week and wraps extra weeks to a new row', () => {
    const markup = renderToStaticMarkup(
      createElement(AvailabilityHeatmap, {
        data: [
          { week_number: 1, unavailable_count: 2 },
          { week_number: 2, unavailable_count: 0 },
        ],
        month: 0,
        year: 2026,
      })
    );

    expect(markup).toContain('grid-cols-[repeat(auto-fit,minmax(99px,1fr))]');
    expect(markup).toContain('min-w-0 break-words rounded-lg');
  });
});
