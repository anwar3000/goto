import type { CapacitorConfig } from '@capacitor/cli';
const config: CapacitorConfig = {
  appId: 'cc.thepetals.gotoapp', appName: 'GoTo', webDir: 'dist',
  android: { backgroundColor: '#0F1613' },
  plugins: { SystemBars: { insetsHandling: 'css' } },
};
export default config;
