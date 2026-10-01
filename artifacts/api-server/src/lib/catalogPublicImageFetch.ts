import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { Readable } from "node:stream";

const MAX_REDIRECTS = 3;

export interface CatalogImageResponse {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  body?: ReadableStream<Uint8Array> | null;
  arrayBuffer?(): Promise<ArrayBuffer>;
}

export interface CatalogPublicImageFetchDependencies {
  resolve(hostname: string): Promise<Array<{ address: string; family: number }>>;
  request(
    url: URL,
    signal: AbortSignal,
    addresses: Array<{ address: string; family: number }>,
  ): Promise<CatalogImageResponse & { headers: { get(name: string): string | null } }>;
}

function isPrivateIpv4(address: string): boolean {
  const [a, b, c] = address.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || (b === 0 && c === 0) || (b === 88 && c === 99) ||
      (b === 0 && c === 2) || (b === 168 && c === 0))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113);
}

function ipv6Groups(address: string): number[] {
  let value = address.toLowerCase();
  const mapped = value.match(/^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapped) {
    const octets = mapped[2].split(".").map(Number);
    value = `${mapped[1]}${((octets[0] << 8) | octets[1]).toString(16)}:${((octets[2] << 8) | octets[3]).toString(16)}`;
  }
  const halves = value.split("::");
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves[1] ? halves[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return [];
  return [...left, ...Array(missing).fill("0"), ...right].map((part) => parseInt(part || "0", 16));
}

function isPrivateIpv6(address: string): boolean {
  const groups = ipv6Groups(address);
  if (groups.length !== 8 || groups.some((group) => !Number.isFinite(group))) return true;
  const [first, second] = groups;
  const isIpv4Mapped = groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff;
  if (isIpv4Mapped) {
    const ipv4 = [
      groups[6] >> 8, groups[6] & 255, groups[7] >> 8, groups[7] & 255,
    ].join(".");
    return isPrivateIpv4(ipv4);
  }
  // Only globally routable unicast space is accepted; this excludes unspecified,
  // loopback, ULA, link-local, multicast, and other special-use ranges.
  return (first & 0xe000) !== 0x2000 ||
    (first === 0x2001 && second === 0x0db8);
}

function isPublicAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 4) return !isPrivateIpv4(address);
  if (family === 6) return !isPrivateIpv6(address);
  return false;
}

function validateUrl(rawUrl: string | URL): URL {
  let url: URL;
  try {
    url = rawUrl instanceof URL ? new URL(rawUrl.href) : new URL(rawUrl);
  } catch {
    throw new Error("Invalid catalog image URL.");
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      (url.port && !["80", "443"].includes(url.port)) ||
      hostname === "localhost" || hostname.endsWith(".localhost") ||
      hostname.endsWith(".local") || hostname.endsWith(".internal")) {
    throw new Error("Catalog image URL must use a public HTTP(S) destination.");
  }
  if (net.isIP(hostname) && !isPublicAddress(hostname)) {
    throw new Error("Catalog image URL resolves to a non-public address.");
  }
  return url;
}

async function resolvePublicAddresses(
  url: URL,
  resolver: CatalogPublicImageFetchDependencies["resolve"],
): Promise<Array<{ address: string; family: number }>> {
  const hostname = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (net.isIP(hostname)) {
    return [{ address: hostname, family: net.isIP(hostname) }];
  }
  const addresses = await resolver(hostname);
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new Error("Catalog image hostname does not resolve exclusively to public addresses.");
  }
  return addresses;
}

type PinnedRequestOptions = http.RequestOptions & { autoSelectFamily?: boolean };

type PinnedNativeRequestFactory = (
  url: URL,
  options: PinnedRequestOptions,
  callback: (response: http.IncomingMessage) => void,
) => Pick<http.ClientRequest, "once" | "end">;

const defaultNativeRequest: PinnedNativeRequestFactory = (url, options, callback) =>
  (url.protocol === "https:" ? https : http).request(url, options, callback);

export function requestPinnedAddress(
  url: URL,
  signal: AbortSignal,
  addresses: Array<{ address: string; family: number }>,
  nativeRequest: PinnedNativeRequestFactory = defaultNativeRequest,
): Promise<CatalogImageResponse & { headers: { get(name: string): string | null } }> {
  const address = addresses[0];
  if (!address) return Promise.reject(new Error("No public address available."));
  return new Promise((resolve, reject) => {
    const lookupPinned = ((
      _hostname: string,
      options: { all?: boolean } | number,
      callback: (...args: any[]) => void,
    ) => {
      if (typeof options === "object" && options?.all) {
        callback(null, [address]);
      } else {
        callback(null, address.address, address.family);
      }
    }) as typeof import("node:dns").lookup;
    const requestOptions: PinnedRequestOptions = {
      method: "GET",
      signal,
      autoSelectFamily: false,
      lookup: lookupPinned,
    };
    const request = nativeRequest(url, requestOptions, (response) => {
      const rawHeaders = response.headers;
      const body = Readable.toWeb(response) as ReadableStream<Uint8Array>;
      resolve({
        ok: (response.statusCode ?? 0) >= 200 && (response.statusCode ?? 0) < 300,
        status: response.statusCode ?? 0,
        headers: {
          get(name: string) {
            const value = rawHeaders[name.toLowerCase()];
            return Array.isArray(value) ? value.join(", ") : value ?? null;
          },
        },
        body,
      });
    });
    request.once("error", reject);
    request.end();
  });
}

const defaultDependencies: CatalogPublicImageFetchDependencies = {
  resolve: (hostname) => lookup(hostname, { all: true, verbatim: true }),
  request: requestPinnedAddress,
};

/** Fetch an image while checking and pinning the public DNS address for each hop. */
export async function fetchPublicCatalogImage(
  inputUrl: string,
  signal: AbortSignal,
  dependencies: CatalogPublicImageFetchDependencies = defaultDependencies,
): Promise<CatalogImageResponse> {
  let url = validateUrl(inputUrl);
  for (let redirects = 0; ; redirects += 1) {
    if (signal.aborted) throw signal.reason ?? new Error("Catalog image request aborted.");
    const addresses = await resolvePublicAddresses(url, dependencies.resolve);
    if (signal.aborted) throw signal.reason ?? new Error("Catalog image request aborted.");
    const response = await dependencies.request(url, signal, addresses);
    if (response.status < 300 || response.status >= 400) return response;
    const location = response.headers.get("location");
    // Do not leave redirect bodies open while following the next hop.
    try {
      await response.body?.cancel();
    } catch {
      // A redirect body may already have been closed by the server.
    }
    if (!location || redirects >= MAX_REDIRECTS) {
      throw new Error("Catalog image URL exceeded the redirect limit.");
    }
    const nextUrl = validateUrl(new URL(location, url));
    url = nextUrl;
  }
}