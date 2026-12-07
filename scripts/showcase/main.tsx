import { createRoot } from 'react-dom/client';
import '@xterm/xterm/css/xterm.css';
import '../../src/renderer/styles/app.css';
import './showcase.css';
import { App } from '../../src/renderer/App.tsx';
import { SCENES } from './fixtures.ts';
import { showcaseApi } from './showcaseApi.ts';

const DEFAULT_SCENE = 'workspace';

const sceneName = new URLSearchParams(window.location.search).get('scene') ?? DEFAULT_SCENE;
const focus = SCENES[sceneName];
if (focus === undefined) throw new Error(`unknown scene ${sceneName}; known: ${Object.keys(SCENES).join(', ')}`);
const root = document.getElementById('root');
if (root === null) throw new Error('missing #root');

createRoot(root).render(
  <>
    <div className="window-controls" aria-hidden="true">
      <span />
      <span />
      <span />
    </div>
    <App api={showcaseApi(focus)} />
  </>,
);
