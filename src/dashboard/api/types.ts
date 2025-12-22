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
