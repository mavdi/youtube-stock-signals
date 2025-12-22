import type { WorkflowSummary, WorkflowEdge } from '../types.js';

interface MockExecution {
  workflowType: string;
  status: { name: string };
  startTime?: Date;
  closeTime?: Date;
}

export class TemporalService {
  private mockExecutions: MockExecution[] = [];

  setMockExecutions(executions: MockExecution[]): void {
    this.mockExecutions = executions;
  }

  async getWorkflowSummaries(): Promise<WorkflowSummary[]> {
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const summaryMap = new Map<string, WorkflowSummary>();

    for (const exec of this.mockExecutions) {
      if (!summaryMap.has(exec.workflowType)) {
        summaryMap.set(exec.workflowType, {
          workflowType: exec.workflowType,
          running: 0,
          completed: 0,
          failed: 0,
          avgDurationMs: null,
        });
      }

      const summary = summaryMap.get(exec.workflowType)!;

      if (exec.status.name === 'RUNNING') {
        summary.running++;
      } else if (exec.status.name === 'COMPLETED' && exec.closeTime && exec.closeTime >= oneHourAgo) {
        summary.completed++;
      } else if (exec.status.name === 'FAILED' && exec.closeTime && exec.closeTime >= oneHourAgo) {
        summary.failed++;
      }
    }

    return Array.from(summaryMap.values());
  }

  getWorkflowEdges(): WorkflowEdge[] {
    // Static workflow relationships based on our pipeline
    return [
      { source: 'scrapeChannels', target: 'scrapeChannel' },
      { source: 'scrapeChannel', target: 'extractVideo' },
      { source: 'extractVideo', target: 'trackPrices' },
      { source: 'trackPrices', target: 'scoreAccuracy' },
      { source: 'scoreAccuracy', target: 'buildFeatures' },
      { source: 'backfillAll', target: 'backfill' },
    ];
  }
}
