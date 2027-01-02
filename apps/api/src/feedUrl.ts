import { isIP } from 'node:net';

// Shared syntax check for subscriptions, redirects and public feed choices.
// The Node transport also checks DNS results and pins the HTTPS connection.
export function feedUrl(value:string, base?:URL) {
  const url = new URL(value,base);
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      url.href.length > 2048 || isIP(url.hostname.replace(/^\[|\]$/g,'')) ||
      !url.hostname.includes('.') || /(?:^|\.)(?:localhost|local|internal|home|onion)\.?$/i.test(url.hostname))
    throw Error('Use a public HTTPS feed.');
  url.hash = '';
  return url;
}
