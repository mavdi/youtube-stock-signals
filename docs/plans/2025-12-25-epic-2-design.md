# Epic 2: Price Data Integration - Design Document

**Date:** 2025-12-25
**Status:** Ready for implementation

## Overview

This document captures the design decisions and refinements made during brainstorming for Epic 2 implementation.

## Current State

**Existing infrastructure:**
- `tiingo.ts`: Fetches prices but only returns `{ticker, date, close}` (no full OHLCV)
- `schema.ts`: Price type is minimal `{ticker, date, close}`
- `db.ts`: prices table has just `ticker, date, close`
- `db.ts` activities: Basic `savePrice`, `savePrices`, `getPrice` - missing weekend/lookback logic

## Refined Scope

| Phase | Deliverables |
|-------|-------------|
| E2.1 | Full OHLCV schema + migration (drop/rebuild) |
| E2.2 | Storage layer: `savePrices`, `getPrice`, `getClosestPrice`, `getLatestPriceDate`, `getDistinctMentionTickers` |
| E2.3 | `backfillPricesForTicker` activity, `backfillPricesWorkflow` |
| E2.4 | `dailyPriceSyncWorkflow`, baseline config `['SPY', 'QQQ']` |
| E2.5 | Lookup API: `getPriceAt`, `getPricesAtWindows`, `getPricesWithBaseline`, `getValidatableWindows` |
| E2.6 | Edge cases: weekend fallback, holiday handling, retry with exponential backoff |
| E2.7 | Detection only: `detectDelistedTickers()`, `enrichDelistingInfo()` |

## Key Design Decisions

### 1. E2.7 Split (Detection vs Resolution)

**Problem:** E2.7 originally included `resolveDelistedOutcomes()` which requires the new multi-window outcomes schema from E3.

**Decision:** Split E2.7 into:
- **E2.7 (in E2):** Detection only - identify delisted tickers
- **E3.10 (in E3):** Resolution - calculate and save outcomes for delisted tickers

**Rationale:** Clean separation of concerns. Detection uses existing tables; resolution needs the new outcomes schema.

### 2. Baseline Tickers

**Problem:** Original plan included VXX (VIX futures ETN) in baseline tickers.

**Decision:** Use `['SPY', 'QQQ']` only. Remove VXX.

**Rationale:** VXX is for volatility calculation, not price baseline. Volatility is handled separately in E5.6 using SPY realized volatility (calculated from OHLCV data), not VXX price tracking.

### 3. SQL Parameter Fix

**Problem:** `getClosestPriceStmt` had 4 SQL parameters but was typed for 3.

**Decision:** Fixed to `prepare<[string, string, string, number]>`.

## Execution Order

```
E2.1 Schema (OHLCV)
  │
  ▼
E2.2 Storage Layer
  │
  ├──────────────────┐
  ▼                  ▼
E2.3 Backfill    E2.6 Edge Cases
  │                  │
  └────────┬─────────┘
           ▼
      E2.4 Daily Sync
           │
           ▼
      E2.5 Lookup API
           │
           ▼
      E2.7 Detection Only
```

## Testing Strategy

### E2.1 Tests
- Schema has all OHLCV fields
- Price record round-trips correctly
- Migration drops old table and creates new

### E2.2 Tests
- `savePrices` upserts correctly
- `getClosestPrice("AAPL", "2024-12-25")` returns Dec 24 (Christmas)
- `getClosestPrice("AAPL", "2024-12-28")` returns Dec 27 (Saturday → Friday)

### E2.3 Tests
- Backfill for new ticker fetches full range
- Backfill for existing ticker only fetches delta
- Invalid ticker logs warning, continues

### E2.4 Tests
- Sync fetches all mention tickers + baselines
- Skips weekends
- Handles partial failures

### E2.5 Tests
- `getPricesAtWindows` returns map of offset → price
- `getValidatableWindows` for 40-day-old prediction returns `[0, 7, 30]`

### E2.6 Tests
- 3-day weekend falls back correctly
- API retry with exponential backoff works

### E2.7 Tests
- Delisted ticker detected from `valid_tickers.end_date`
- Detection doesn't throw on missing data

## Dependencies

**From E1:**
- `getDistinctMentionTickers()` queries mentions table
- Backfill triggered when new tickers discovered in extraction

**To E3:**
- E3.10 uses E2.7's `detectDelistedTickers()` for outcome resolution
- E3.5 uses E2.5's lookup API for validation

## Files Modified

- `docs/plans/2025-12-23-epic-2-price-data-integration.md` - Updated E2.4, E2.7, summary
- `docs/plans/2025-12-23-epic-3-validation-layer.md` - Added E3.10 for delisted outcome resolution
