import './styles.css';
import { MediaWindow } from './MediaWindow.js';
import { App } from './App.js';
import { createRoot } from 'react-dom/client';

const root = document.getElementById('root');
if (!root) throw new Error('Falta el nodo de montaje');
createRoot(root).render(
  ['#player', '#reader'].includes(location.hash) ? <MediaWindow /> : <App />,
);
