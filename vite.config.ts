import { defineConfig } from 'vite';
import solid from '@solidjs/vite-plugin';
import tailwind from '@tailwindcss/vite';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const single = process.env.SINGLE_FILE === '1';

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

function singleFileInline() {
  return {
    name: 'hopwise-single-inline',
    enforce: 'post' as const,
    generateBundle(_opts: unknown, bundle: Record<string, any>) {
      const htmlKey = Object.keys(bundle).find((k) => k.endsWith('index.html'));
      if (!htmlKey) return;
      const htmlAsset = bundle[htmlKey];
      let html: string = typeof htmlAsset.source === 'string' ? htmlAsset.source : new TextDecoder().decode(htmlAsset.source);
      for (const [key, item] of Object.entries(bundle)) {
        if (key === htmlKey) continue;
        if (item.type === 'chunk' && key.endsWith('.js')) {
          const re = new RegExp(`<script[^>]*src=["'][^"']*${item.fileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]*></script>`);
          if (re.test(html)) {
            const code = item.code.replace(/<\/script/gi, '<\\/script');
            html = html.replace(re, () => `<script type="module">${code}</script>`);
          }
        } else if (key.endsWith('.css')) {
          const re = new RegExp(`<link[^>]*href=["'][^"']*${item.fileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]*>`);
          const css = typeof item.source === 'string' ? item.source : new TextDecoder().decode(item.source);
          if (re.test(html)) html = html.replace(re, () => `<style>${css}</style>`);
        } else if (item.type === 'asset') {
          // Inline images/fonts as data URLs when referenced
          const ext = key.split('.').pop()?.toLowerCase() ?? '';
          const mime = ext === 'svg' ? 'image/svg+xml' : ext === 'png' ? 'image/png' : ext === 'ico' ? 'image/x-icon' : 'application/octet-stream';
          const b64 = Buffer.from(item.source).toString('base64');
          const dataUrl = `data:${mime};base64,${b64}`;
          html = html.split(item.fileName).join(dataUrl);
          html = html.split('/' + item.fileName).join(dataUrl);
        }
        delete bundle[key];
      }
      html = html.replace(/<link[^>]*rel=["']modulepreload["'][^>]*>/g, '');
      htmlAsset.source = html;
      // remove non-html assets from bundle
      for (const key of Object.keys(bundle)) if (key !== htmlKey) delete bundle[key];
    },
  };
}

export default defineConfig({
  plugins: [solid(), tailwind(), ...(single ? [singleFileInline()] : [])],
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 600,
    cssCodeSplit: !single,
    assetsInlineLimit: single ? 100000000 : 4096,
    rollupOptions: single ? { output: { inlineDynamicImports: true, entryFileNames: 'assets/app.js', assetFileNames: 'assets/[name][extname]' } } : undefined,
    outDir: single ? 'dist-single' : 'dist',
    emptyOutDir: true,
  },
  server: { port: 5173, host: '127.0.0.1' },
});
