import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';

// HTTPS=1 npm run dev  -> self-signed HTTPS so a phone on the same Wi-Fi can use GPS + motion sensors.
export default defineConfig({
  base: './',
  plugins: [react(), ...(process.env.HTTPS ? [basicSsl()] : [])],
  server: { host: true },
  test: { environment: 'node' },
} as any);
