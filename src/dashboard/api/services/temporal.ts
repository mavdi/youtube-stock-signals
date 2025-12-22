import { Connection, Client } from '@temporalio/client';
import type { WorkflowSummary, WorkflowEdge } from '../types.js';

interface MockExecution {
  workflowType: string;
  status: { name: string };
  startTime?: Date;
  closeTime?: Date;
}

export class TemporalService {
  private client: Client | null = null;
  private mockExecutions: MockExecution[] | null = null;

  setMockExecutions(executions: MockExecution[]): void {
    this.mockExecutions = executions;
  }

  private async getClient(): Promise<Client> {
    if (this.client) return this.client;

    const connection = await Connection.connect({
      address: process.env.TEMPORAL_ADDRESS || 'localhost:7233',
    });

    this.client = new Client({
      connection,
      namespace: process.env.TEMPORAL_NAMESPACE || 'default',
    });

    return this.client;
  }

  async getWorkflowSummaries(): Promise<WorkflowSummary[]> {
    // Use mock data if set (for testing)
    if (this.mockExecutions) {
      return this.aggregateExecutions(this.mockExecutions);
    }

    try {
      const client = await this.getClient();
      const executions: MockExecution[] = [];

      // Query running workflows
      for await (const workflow of client.workflow.list({
        query: 'ExecutionStatus="Running"',
      })) {
        executions.push({
          workflowType: workflow.type || 'unknown',
          status: { name: 'RUNNING' },
          startTime: workflow.startTime,
        });
      }

      // Query completed in last hour
      const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      for await (const workflow of client.workflow.list({
        query: `ExecutionStatus="Completed" AND CloseTime > "${oneHourAgo}"`,
      })) {
        executions.push({
          workflowType: workflow.type || 'unknown',
          status: { name: 'COMPLETED' },
          closeTime: workflow.closeTime,
        });
      }

      // Query failed in last hour
      for await (const workflow of client.workflow.list({
        query: `ExecutionStatus="Failed" AND CloseTime > "${oneHourAgo}"`,
      })) {
        executions.push({
          workflowType: workflow.type || 'unknown',
          status: { name: 'FAILED' },
          closeTime: workflow.closeTime,
        });
      }

      return this.aggregateExecutions(executions);
    } catch (error) {
      console.error('Error fetching from Temporal:', error);
      // Return empty array if Temporal is not available
      return [];
    }
  }

  private aggregateExecutions(executions: MockExecution[]): WorkflowSummary[] {
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const summaryMap = new Map<string, WorkflowSummary>();

    for (const exec of executions) {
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
    // Edge names must match actual workflow type names from Temporal
    return [
      { source: 'scrapeChannelsWorkflow', target: 'scrapeChannelWorkflow' },
      { source: 'scrapeChannelWorkflow', target: 'extractVideoWorkflow' },
      { source: 'extractVideoWorkflow', target: 'trackPricesWorkflow' },
      { source: 'trackPricesWorkflow', target: 'scoreAccuracyWorkflow' },
      { source: 'scoreAccuracyWorkflow', target: 'buildFeaturesWorkflow' },
      { source: 'backfillAllWorkflow', target: 'backfillWorkflow' },
    ];
  }
}
