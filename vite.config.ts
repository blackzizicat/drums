import { defineConfig } from 'vite';

// base を相対にしておくと Capacitor(WKWebView) のローカル配信でもそのまま動く
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
