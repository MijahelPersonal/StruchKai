import { App } from './App.js';
import { createRoot } from 'react-dom/client';

const root = document.getElementById('root');
if (!root) throw new Error('Falta el nodo de montaje');
createRoot(root).render(<App />);
