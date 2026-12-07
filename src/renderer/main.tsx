import { createRoot } from 'react-dom/client';
import '@xterm/xterm/css/xterm.css';
import './styles/app.css';
import { App } from './App.tsx';

const root = document.getElementById('root');
if (root === null) throw new Error('missing #root');
createRoot(root).render(<App api={window.binnacle} />);
