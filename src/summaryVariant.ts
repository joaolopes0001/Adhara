/**
 * Where the Summary opens, chosen by `?variante=` in the address: `c`, the bottom panel, beside Trace, Audit
 * and Changes (the default), or `a`, a box under a button of the top bar. The two are offered side by side
 * until one is chosen; every difference between them reads this one value.
 */
export type SummaryVariant = 'a' | 'c';
export const summaryVariant: SummaryVariant =
  typeof location !== 'undefined' && new URLSearchParams(location.search).get('variante') === 'a'
    ? 'a'
    : 'c';
