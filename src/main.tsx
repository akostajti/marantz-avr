import '@fontsource/ibm-plex-mono/300.css';
import '@fontsource/space-grotesk/400.css';
import '@fontsource/space-grotesk/700.css';
import { createRoot } from 'react-dom/client';
import { createController } from './core/controller';
import { bridgeTransport } from './transport/bridge';
import { App } from './ui/App';
import './ui/styles.css';

// Phase 3 replaces the bridge with the native Capacitor transport.
const controller = createController(
  bridgeTransport(),
  { get: (k) => localStorage.getItem(k), set: (k, v) => localStorage.setItem(k, v) },
  // The fake receiver listens on loopback; production builds never accept it.
  { allowLoopback: import.meta.env.DEV },
);

createRoot(document.getElementById('root')!).render(<App controller={controller} />);
