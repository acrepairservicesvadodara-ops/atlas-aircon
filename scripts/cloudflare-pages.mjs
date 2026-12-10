import { readFileSync, writeFileSync } from 'node:fs';

const { redirects, headers } = JSON.parse(readFileSync('vercel.json', 'utf8'));
const pagesRedirects = new Set(redirects.map(({ source, destination, permanent }) => {
  const path = source.startsWith('/blog/:slug+') ? '/blog/*' : source;
  return `${path} ${destination} ${permanent ? 301 : 302}`;
}));
const pagesHeaders = headers.map(({ source, headers }) => [
  source.replace('(.*)', '*'),
  ...headers.map(({ key, value }) => `  ${key}: ${value}`),
].join('\n'));

writeFileSync('dist/_redirects', [...pagesRedirects].join('\n') + '\n');
writeFileSync('dist/_headers', pagesHeaders.join('\n\n') + '\n');
