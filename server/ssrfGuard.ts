/**
 * Klipin AI - Anti-SSRF Safe HTTP Fetcher
 * Protects server from Server-Side Request Forgery when users provide external material URLs.
 */

import dns from 'dns/promises';
import http from 'http';
import https from 'https';
import { URL } from 'url';

export interface SafeFetchResult {
  url: string;
  contentType: string;
  buffer: Buffer;
  text: string;
  status: number;
}

export interface SafeFetchOptions {
  maxSizeBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
}

const DEFAULT_MAX_SIZE = 15 * 1024 * 1024; // 15 MB
const DEFAULT_TIMEOUT_MS = 8000; // 8 seconds
const DEFAULT_MAX_REDIRECTS = 3;

/**
 * Check whether an IPv4 or IPv6 address belongs to private/internal/cloud metadata range
 */
export function isPrivateOrReservedIp(ip: string): boolean {
  const cleanIp = ip.trim().toLowerCase();

  // IPv6 checks
  if (cleanIp === '::1' || cleanIp === '::' || cleanIp.startsWith('fe80:') || cleanIp.startsWith('fc00:') || cleanIp.startsWith('fd00:')) {
    return true;
  }

  // IPv4 mapped into IPv6 (e.g. ::ffff:127.0.0.1)
  const mappedMatch = cleanIp.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  const ipv4 = mappedMatch ? mappedMatch[1] : cleanIp;

  const parts = ipv4.split('.').map((p) => parseInt(p, 10));
  if (parts.length !== 4 || parts.some((p) => isNaN(p) || p < 0 || p > 255)) {
    // If not a valid IPv4 and not matched IPv6 above, could be unresolved or domain
    return false;
  }

  const [a, b, c, d] = parts;

  // 127.0.0.0/8 (Loopback)
  if (a === 127) return true;

  // 0.0.0.0/8 (Current network)
  if (a === 0) return true;

  // 10.0.0.0/8 (RFC 1918 Private)
  if (a === 10) return true;

  // 172.16.0.0/12 (RFC 1918 Private: 172.16.x.x - 172.31.x.x)
  if (a === 172 && b >= 16 && b <= 31) return true;

  // 192.168.0.0/16 (RFC 1918 Private)
  if (a === 192 && b === 168) return true;

  // 169.254.0.0/16 (Link-local & AWS/GCP/Azure Cloud Metadata 169.254.169.254)
  if (a === 169 && b === 254) return true;

  // 100.64.0.0/10 (Carrier Grade NAT)
  if (a === 100 && b >= 64 && b <= 127) return true;

  // 192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24 (TEST-NET-1, 2, 3)
  if ((a === 192 && b === 0 && c === 2) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)) {
    return true;
  }

  // 224.0.0.0/4 (Multicast) & 240.0.0.0/4 (Reserved) & 255.255.255.255
  if (a >= 224) return true;

  return false;
}

/**
 * Validates whether a target URL is safe from SSRF attacks.
 * Throws an informative Error if the URL is dangerous or points to private endpoints.
 */
export async function validateSafeUrl(urlStr: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    throw new Error('Format URL tidak valid. Pastikan diawali dengan http:// atau https://');
  }

  // 1. Enforce HTTP/HTTPS only
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Protokol "${parsed.protocol}" tidak diizinkan. Hanya http:// dan https:// yang didukung.`);
  }

  const hostname = parsed.hostname.toLowerCase().trim();

  // 2. Reject localhost names
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname === '127.0.0.1' ||
    hostname === '0.0.0.0' ||
    hostname === '[::1]' ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.local')
  ) {
    throw new Error('Akses ke localhost, alamat loopback, atau jaringan lokal diblokir demi keamanan.');
  }

  // 3. Reject direct raw private IP addresses
  if (isPrivateOrReservedIp(hostname.replace(/^\[|\]$/g, ''))) {
    throw new Error('Akses ke alamat IP privat atau metadata cloud (169.254.169.254) diblokir demi keamanan.');
  }

  // 4. DNS Resolution Check to prevent DNS Rebinding / Intranet spoofing
  try {
    const addresses = await dns.lookup(hostname, { all: true });
    if (!addresses || addresses.length === 0) {
      throw new Error(`Hostname "${hostname}" tidak dapat dijangkau (DNS Lookup gagal).`);
    }

    for (const record of addresses) {
      if (isPrivateOrReservedIp(record.address)) {
        throw new Error(`Alamat DNS "${hostname}" teresolusi ke IP privat/terlarang (${record.address}). Akses ditolak.`);
      }
    }
  } catch (err: any) {
    if (err.message && err.message.includes('Akses')) {
      throw err;
    }
    throw new Error(`Gagal memverifikasi domain "${hostname}": ${err.message || 'Domain tidak ditemukan'}`);
  }

  return parsed;
}

/**
 * Safely fetches external content with size limits, timeout, and redirect guard.
 */
export async function safeFetchExternalMaterial(
  urlStr: string,
  options: SafeFetchOptions = {}
): Promise<SafeFetchResult> {
  const maxSizeBytes = options.maxSizeBytes || DEFAULT_MAX_SIZE;
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;

  let currentUrl = urlStr;
  let redirectsRemaining = maxRedirects;

  while (redirectsRemaining >= 0) {
    const safeUrl = await validateSafeUrl(currentUrl);

    const client = safeUrl.protocol === 'https:' ? https : http;

    const fetchPromise = new Promise<SafeFetchResult>((resolve, reject) => {
      const req = client.request(
        safeUrl,
        {
          method: 'GET',
          headers: {
            'User-Agent': 'KlipinAI-MaterialFetcher/1.0 (+https://klipinai.local)',
            Accept: 'text/html,application/xhtml+xml,application/pdf,text/plain,application/json,*/*',
          },
        },
        (res) => {
          const statusCode = res.statusCode || 500;

          // Handle redirects
          if ([301, 302, 303, 307, 308].includes(statusCode) && res.headers.location) {
            const redirectTarget = new URL(res.headers.location, safeUrl).toString();
            res.resume(); // Discard body
            return resolve({
              url: redirectTarget,
              contentType: 'redirect',
              buffer: Buffer.alloc(0),
              text: '',
              status: statusCode,
            });
          }

          if (statusCode < 200 || statusCode >= 300) {
            res.resume();
            if (statusCode === 401 || statusCode === 403) {
              return reject(
                new Error(
                  `Materi tidak dapat diakses (HTTP ${statusCode}). Jika ini Google Docs/Drive, pastikan setelan akses publik aktif ("Siapa saja yang memiliki link"). Anda juga bisa mengunggah dokumen langsung secara manual.`
                )
              );
            }
            return reject(new Error(`Server materi merespons dengan kode error HTTP ${statusCode}.`));
          }

          const contentType = (res.headers['content-type'] || 'application/octet-stream').toLowerCase();
          const contentLength = parseInt(res.headers['content-length'] || '0', 10);

          if (contentLength > maxSizeBytes) {
            res.destroy();
            return reject(
              new Error(`Ukuran file melebihi batas maksimum (${(maxSizeBytes / (1024 * 1024)).toFixed(0)} MB).`)
            );
          }

          const chunks: Buffer[] = [];
          let downloaded = 0;

          res.on('data', (chunk: Buffer) => {
            downloaded += chunk.length;
            if (downloaded > maxSizeBytes) {
              res.destroy();
              return reject(
                new Error(`Unduhan dibatalkan: ukuran melebihi ${(maxSizeBytes / (1024 * 1024)).toFixed(0)} MB.`)
              );
            }
            chunks.push(chunk);
          });

          res.on('end', () => {
            const buffer = Buffer.concat(chunks);
            let text = '';
            // If text or html or json, decode text
            if (
              contentType.includes('text') ||
              contentType.includes('json') ||
              contentType.includes('xml') ||
              contentType.includes('html')
            ) {
              text = buffer.toString('utf-8');
              if (contentType.includes('html')) {
                // Strip scripts, styles, and html tags to get readable plain text
                text = text
                  .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, ' ')
                  .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, ' ')
                  .replace(/<[^>]+>/g, ' ')
                  .replace(/&nbsp;/g, ' ')
                  .replace(/&amp;/g, '&')
                  .replace(/&quot;/g, '"')
                  .replace(/\s+/g, ' ')
                  .trim();
              }
            }
            resolve({
              url: currentUrl,
              contentType,
              buffer,
              text,
              status: statusCode,
            });
          });

          res.on('error', (err) => reject(err));
        }
      );

      req.on('timeout', () => {
        req.destroy();
        reject(new Error(`Waktu pengambilan materi melebihi batas (${timeoutMs / 1000} detik).`));
      });

      req.setTimeout(timeoutMs);

      req.on('error', (err) => {
        reject(new Error(`Gagal mengambil materi dari URL: ${err.message}`));
      });

      req.end();
    });

    const result = await fetchPromise;
    if (result.contentType === 'redirect') {
      currentUrl = result.url;
      redirectsRemaining--;
      continue;
    }

    return result;
  }

  throw new Error('Terlalu banyak pengalihan (redirect loop) saat mengambil materi.');
}
