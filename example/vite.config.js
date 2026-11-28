import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import ink from 'vite-plugin-ink';

export default defineConfig({ plugins: [react(), ink()] });
