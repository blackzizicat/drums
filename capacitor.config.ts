import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.example.drumgarage', // 仮。公開前に自分の Bundle ID へ変更する
  appName: 'Drum Garage',
  webDir: 'dist',
  ios: { contentInset: 'never', backgroundColor: '#0c0d10' },
};

export default config;
