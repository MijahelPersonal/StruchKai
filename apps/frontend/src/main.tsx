import { Account } from './Account.js';
import { Catalog } from './Catalog.js';
import { EpisodeBot } from './EpisodeBot.js';
import { Player } from './player/Player.js';
import { createRoot } from 'react-dom/client';

const root = document.getElementById('root');
if (!root) throw new Error('Falta el nodo de montaje');
createRoot(root).render(
  <main>
    <h1>StruchKai</h1>
    <p>Biblioteca de anime y manga</p>
    <Account />
    <Catalog />
    <EpisodeBot />
    <Player />
  </main>,
);
