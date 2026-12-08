import { createRoot } from 'react-dom/client';
import '@xterm/xterm/css/xterm.css';
import './styles/app.css';
import { App } from './App.tsx';
import { WindowErrorBoundary } from './components/WindowErrorBoundary.tsx';

const root = document.getElementById('root');
if (root === null) throw new Error('missing #root');
createRoot(root).render(
  <WindowErrorBoundary onReload={() => window.binnacle.reloadWindow()}>
    <App api={window.binnacle} />
  </WindowErrorBoundary>,
);
