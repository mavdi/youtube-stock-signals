import { executeChild, log } from '@temporalio/workflow';
import { dailyPriceSyncWorkflow, type DailySyncResult } from './dailyPriceSync.js';
import { dailyValidationWorkflow, type ValidationReport } from './dailyValidation.js';
import { dailyAggregationsWorkflow, type AggregationsReport } from './dailyAggregations.js';
import { dailyFeatureBuildWorkflow, type FeatureBuildReport } from './dailyFeatureBuild.js';

/**
 * Extract root cause message from nested Temporal errors.
 * Child workflow failures wrap the original error in cause chain.
 */
function extractErrorMessage(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }

  // Walk the cause chain to find the root cause
  let current: Error = error;
  while (current.cause instanceof Error) {
    current = current.cause;
  }

  return current.message;
}

export interface DailyPipelineReport {
  date: string;
  priceSync: DailySyncResult | null;
  validation: ValidationReport | null;
  aggregations: AggregationsReport | null;
  featureBuild: FeatureBuildReport | null;
  success: boolean;
  error?: string;
}

export async function dailyPipelineWorkflow(
  date: string
): Promise<DailyPipelineReport> {
  log.info('Starting daily pipeline', { date });

  const report: DailyPipelineReport = {
    date,
    priceSync: null,
    validation: null,
    aggregations: null,
    featureBuild: null,
    success: false,
  };

  try {
    // Phase 1: Sync prices (E2.4)
    log.info('Phase 1: Price sync');
    report.priceSync = await executeChild(dailyPriceSyncWorkflow, {
      args: [date],
      workflowId: `daily-price-sync-${date}`,
    });

    // Skip remaining phases if price sync was skipped (weekend)
    if (report.priceSync.skipped) {
      log.info('Skipping remaining phases (price sync skipped)', { reason: report.priceSync.skipReason });
      report.success = true;
      return report;
    }

    // Phase 2: Validate mentions with mature windows (E3.5)
    log.info('Phase 2: Validation');
    report.validation = await executeChild(dailyValidationWorkflow, {
      args: [date],
      workflowId: `daily-validation-${date}`,
    });

    // Phase 3: Aggregations (E4.3)
    log.info('Phase 3: Aggregations');
    report.aggregations = await executeChild(dailyAggregationsWorkflow, {
      args: [date],
      workflowId: `daily-aggregations-${date}`,
    });

    // Phase 4: Feature Build (E5.8)
    log.info('Phase 4: Feature Build');
    report.featureBuild = await executeChild(dailyFeatureBuildWorkflow, {
      args: [date],
      workflowId: `daily-feature-build-${date}`,
    });

    report.success = true;
    log.info('Daily pipeline completed successfully', {
      priceSyncTickers: report.priceSync.tickerCount,
      validationMentions: report.validation.mentionsProcessed,
      aggregationsChannels: report.aggregations?.channelsProcessed ?? 0,
      aggregationsTickers: report.aggregations?.tickersProcessed ?? 0,
      featureBuildMentions: report.featureBuild?.mentionsProcessed ?? 0,
    });
  } catch (error) {
    // Extract root cause from Temporal's nested error structure
    const msg = extractErrorMessage(error);
    report.error = msg;
    log.error('Daily pipeline failed', { error: msg });
  }

  return report;
}
