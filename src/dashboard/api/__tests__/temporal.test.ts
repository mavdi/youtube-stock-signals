import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TemporalService } from '../services/temporal.js';

// Mock the Temporal client module
vi.mock('@temporalio/client', () => ({
  Connection: {
    connect: vi.fn(),
  },
  Client: vi.fn(),
}));

describe('TemporalService', () => {
  describe('getWorkflowSummaries', () => {
    it('aggregates running workflows by type', async () => {
      const mockExecutions = [
        { workflowType: 'extractVideo', status: { name: 'RUNNING' }, startTime: new Date() },
        { workflowType: 'extractVideo', status: { name: 'RUNNING' }, startTime: new Date() },
        { workflowType: 'scrapeChannel', status: { name: 'RUNNING' }, startTime: new Date() },
      ];

      const service = new TemporalService();
      service.setMockExecutions(mockExecutions);

      const summaries = await service.getWorkflowSummaries();

      const extractVideo = summaries.find(s => s.workflowType === 'extractVideo');
      expect(extractVideo?.running).toBe(2);

      const scrapeChannel = summaries.find(s => s.workflowType === 'scrapeChannel');
      expect(scrapeChannel?.running).toBe(1);
    });

    it('counts completed workflows from last hour', async () => {
      const now = new Date();
      const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
      const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000);

      const mockExecutions = [
        { workflowType: 'extractVideo', status: { name: 'COMPLETED' }, closeTime: now },
        { workflowType: 'extractVideo', status: { name: 'COMPLETED' }, closeTime: oneHourAgo },
        { workflowType: 'extractVideo', status: { name: 'COMPLETED' }, closeTime: twoHoursAgo },
      ];

      const service = new TemporalService();
      service.setMockExecutions(mockExecutions);

      const summaries = await service.getWorkflowSummaries();
      const extractVideo = summaries.find(s => s.workflowType === 'extractVideo');

      // Only 2 within last hour (now and oneHourAgo boundary)
      expect(extractVideo?.completed).toBe(2);
    });

    it('counts failed workflows from last hour', async () => {
      const now = new Date();

      const mockExecutions = [
        { workflowType: 'extractVideo', status: { name: 'FAILED' }, closeTime: now },
        { workflowType: 'extractVideo', status: { name: 'FAILED' }, closeTime: now },
        { workflowType: 'scrapeChannel', status: { name: 'FAILED' }, closeTime: now },
      ];

      const service = new TemporalService();
      service.setMockExecutions(mockExecutions);

      const summaries = await service.getWorkflowSummaries();

      expect(summaries.find(s => s.workflowType === 'extractVideo')?.failed).toBe(2);
      expect(summaries.find(s => s.workflowType === 'scrapeChannel')?.failed).toBe(1);
    });
  });

  describe('getWorkflowEdges', () => {
    it('returns workflow relationships', () => {
      const service = new TemporalService();
      const edges = service.getWorkflowEdges();

      expect(edges).toContainEqual({ source: 'scrapeChannelsWorkflow', target: 'scrapeChannelWorkflow' });
      expect(edges).toContainEqual({ source: 'scrapeChannelWorkflow', target: 'extractVideoWorkflow' });
    });
  });
});
