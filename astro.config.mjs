import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { loadEnv } from 'vite';
import { fileURLToPath } from 'node:url';
import editor from './server/blog-editor.cjs';

const blogEditor = {
  name: 'atlas-blog-editor',
  hooks: {
    'astro:server:setup': ({ server }) => {
      const localRoot = fileURLToPath(new URL('.', import.meta.url));
      const env = loadEnv('development', localRoot, 'BLOG_EDITOR_');
      const credentials = { username: env.BLOG_EDITOR_USERNAME, password: env.BLOG_EDITOR_PASSWORD };
      server.middlewares.use((req, res, next) => {
        if (!/^\/api\/blog-editor\/?(?:\?|$)/.test(req.url || '')) return next();
        void editor.handleEditor(req, res, { localRoot, credentials });
      });
    },
  },
};

export default defineConfig({
  site: 'https://www.atlasaircons.com',
  integrations: [
    blogEditor,
    sitemap({
      filter: (page) => {
        const p = new URL(page).pathname;
        const blocked = [
          '/cart/',
          '/checkout/',
          '/my-account/',
          '/abp-bookings/',
          '/register/',
          '/sitemap-xml/',
          '/ac-gas-charging/',
          '/ac-installation/',
          '/cassette-ac-service/',
          '/industrial-hvac/',
          '/inverter-pcb-repair/',
          '/404/',
        ];
        return !blocked.includes(p) && !/^\/admin(?:\/|$)/.test(p);
      },
    }),
  ],
  output: 'static',
  vite: {
    resolve: {
      alias: {
        '@components': '/src/components',
        '@layouts': '/src/layouts',
        '@styles': '/src/styles',
        '@data': '/src/data',
      },
    },
  },
});
