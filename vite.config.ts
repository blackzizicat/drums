import { defineConfig } from 'vite';

// base を相対にしておくと Capacitor(WKWebView) のローカル配信でもそのまま動く
export default defineConfig({
  base: './',
  // 描画は WebGPU 版の three.js（WebGL2 へも自動で切り替わる）。'three' を読む部品も同じものを使うようにする
  resolve: { alias: [{ find: /^three$/, replacement: 'three/webgpu' }] },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
});
