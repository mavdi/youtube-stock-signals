import { useState, useEffect, useCallback } from 'react';

export interface WorkflowSummary {
  workflowType: string;
  running: number;
  completed: number;
  failed: number;
  avgDurationMs: number | null;
}

export interface WorkflowEdge {
  source: string;
  target: string;
}

export interface SystemOverview {
  workflows: WorkflowSummary[];
  edges: WorkflowEdge[];
  timestamp: string;
}

export function useWorkflowSummary(pollInterval = 3000) {
  const [data, setData] = useState<SystemOverview | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchData = useCallback(async () => {
    try {
      const response = await fetch('/api/workflows/summary');
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const json = await response.json();
      setData(json);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err : new Error('Unknown error'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
    const interval = setInterval(fetchData, pollInterval);
    return () => clearInterval(interval);
  }, [fetchData, pollInterval]);

  return { data, error, loading, refetch: fetchData };
}
