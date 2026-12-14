import fs from 'fs';
import path from 'path';
import unionBy from 'lodash/unionBy.js';
import metadata from './metadata.js';

// Define Cache Location and API Endpoint
const domain = metadata.domain;
const CACHE_FILE_PATH = '.cache/webmentions.json';
const API = 'https://webmention.io/api';
const TOKEN = metadata.webmention_io_token;

async function fetchWebmentions(since, perPage = 10000) {
  // If we don't have a domain name or token, abort
  if (!domain || !TOKEN) {
    console.warn('>>> unable to fetch webmentions: missing domain or token');
    return false;
  }
  let url = `${API}/mentions.jf2?domain=${domain}&token=${TOKEN}&per-page=${perPage}`;
  if (since) {
    url += `&since=${since}`; // only fetch new mentions
  }
  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  } catch (err) {
    // A network failure must not fail the build: the caller falls back to
    // the cached webmentions. Log the cause, never the URL with its token.
    console.warn(
      `>>> could not reach ${API}, using cached webmentions: ${err.cause?.code ?? err.cause?.message ?? err.message}`
    );
    return null;
  }
  if (response.ok) {
    const feed = await response.json();
    console.log(
      `>>> ${feed.children.length} new webmentions fetched from ${API}`
    );
    return feed;
  } else {
    console.error(
      `>>> ${API} answered ${response.status}, using cached webmentions`
    );
  }
  return null;
}

// Merge fresh webmentions with cached entries, unique per id
function mergeWebmentions(a, b) {
  return unionBy(a.children, b.children, 'wm-id');
}

// Save combined webmentions in cache file
function writeToCache(data) {
  const dir = path.dirname(CACHE_FILE_PATH);
  const fileContent = JSON.stringify(data, null, 2);
  // Create cache folder if it doesn't exist already
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  // Write data to cache json file
  fs.writeFile(CACHE_FILE_PATH, fileContent, (err) => {
    if (err) throw err;
    console.log(`>>> webmentions cached to ${CACHE_FILE_PATH}`);
  });
}
// Get cache contents from json file
function readFromCache() {
  if (fs.existsSync(CACHE_FILE_PATH)) {
    const cacheFile = fs.readFileSync(CACHE_FILE_PATH);
    return JSON.parse(cacheFile);
  }
  // no cache found.
  return {
    lastFetched: null,
    children: [],
  };
}

export default async function () {
  console.log('>>> Reading webmentions from cache...');
  const cache = readFromCache();
  if (cache.children.length) {
    console.log(`>>> ${cache.children.length} webmentions loaded from cache`);
  }
  // Only fetch new mentions in production
  if (process.env.NODE_ENV === 'production') {
    console.log('>>> Checking for new webmentions...');
    const feed = await fetchWebmentions(cache.lastFetched);
    if (feed) {
      const children = mergeWebmentions(cache, feed);
      if (children.length === cache.children.length) {
        // Nothing new. The cache is several megabytes, so don't rewrite all
        // of it just to refresh a timestamp. Leaving `lastFetched` where it
        // is only means the next fetch asks for a slightly wider window.
        console.log('>>> no new webmentions, cache left as is');
        return cache;
      }
      const webmentions = {
        lastFetched: new Date().toISOString(),
        children,
      };
      writeToCache(webmentions);
      return webmentions;
    }
  }
  return cache;
}
