import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'dev.marantzremote.app',
  appName: 'Marantz Remote',
  webDir: 'dist',
  // --bg in styles.css: no white flash while the web view loads.
  backgroundColor: '#14110f',
};

export default config;
