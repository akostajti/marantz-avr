import '@fontsource/ibm-plex-mono/300.css';
import '@fontsource/space-grotesk/400.css';
import '@fontsource/space-grotesk/700.css';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { createRoot } from 'react-dom/client';
import { createController, type Storage } from './core/controller';
import { bridgeTransport } from './transport/bridge';
import { capacitorTransport, type MarantzNetPlugin } from './transport/capacitor';
import { preloadedStorage } from './transport/storage';
import type { Transport } from './transport/types';
import { App } from './ui/App';
import './ui/styles.css';

const browserStorage: Storage = {
  get: (k) => localStorage.getItem(k),
  set: (k, v) => localStorage.setItem(k, v),
};

async function start() {
  const native = Capacitor.isNativePlatform();
  // The browser build is for development and reaches the network through the devbridge.
  const transport: Transport = native
    ? capacitorTransport(registerPlugin<MarantzNetPlugin>('MarantzNet'))
    : bridgeTransport();
  // Preferences failing to load must not leave a blank screen: the receiver is then found again.
  const storage = native ? await preloadedStorage(Preferences).catch(() => browserStorage) : browserStorage;
  // The fake receiver listens on loopback; production builds never accept it.
  const controller = createController(transport, storage, { allowLoopback: import.meta.env.DEV });
  createRoot(document.getElementById('root')!).render(<App controller={controller} />);
}

void start();
