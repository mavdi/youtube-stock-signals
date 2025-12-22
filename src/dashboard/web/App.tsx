import { ReactFlowProvider } from '@xyflow/react';
import WorkflowGraph from './components/WorkflowGraph';

export default function App() {
  return (
    <ReactFlowProvider>
      <div style={{ width: '100vw', height: '100vh' }}>
        <WorkflowGraph />
      </div>
    </ReactFlowProvider>
  );
}
