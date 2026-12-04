import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { createWriteStream, openAsBlob } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import ipaddr from "ipaddr.js";

const limits = { image: 40, video: 400, audio: 100 };
export type MediaKind = keyof typeof limits;

export function publicMediaAddress(address: string) {
  const ip = ipaddr.parse(address);
  return (
    ip.range() === "unicast" &&
    (ip.kind() === "ipv4" || ip.toByteArray()[0] >> 5 === 1) &&
    address !== "168.63.129.16"
  );
}

// Resolve and pin each hop. Never forward Soldy headers to a reference host.
async function openMedia(
  url: URL,
  signal: AbortSignal,
  hops = 0,
): Promise<http.IncomingMessage> {
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port
  )
    throw new Error("Use a public HTTP(S) media link on its standard port.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host)
    ? [{ address: host, family: isIP(host) }]
    : await lookup(host, { all: true });
  if (
    !addresses.length ||
    addresses.some(({ address }) => !publicMediaAddress(address))
  )
    throw new Error("The reference must be on a public media host.");
  const target = addresses[0];
  const transport = url.protocol === "https:" ? https : http;
  const response = await new Promise<http.IncomingMessage>(
    (resolve, reject) => {
      transport
        .get(
          url,
          {
            agent: false,
            signal,
            family: target.family,
            lookup: (_name, _options, done) =>
              done(null, target.address, target.family),
          },
          resolve,
        )
        .on("error", reject);
    },
  );
  if (response.statusCode === 200) return response;
  response.destroy();
  if (
    [301, 302, 303, 307, 308].includes(response.statusCode ?? 0) &&
    response.headers.location &&
    hops < 4
  )
    return openMedia(new URL(response.headers.location, url), signal, hops + 1);
  throw new Error("The reference did not return a downloadable file.");
}

export interface HostedMedia {
  blob: Blob;
  name: string;
}

let active = 0;
export async function withHostedMedia<T>(
  raw: string,
  kind: MediaKind,
  use: (file: HostedMedia) => Promise<T>,
  byteLimit = limits[kind] * 1024 * 1024,
): Promise<T> {
  if (active >= 4)
    throw new Error("Media uploads are busy. Try again shortly.");
  const url = new URL(raw);
  active++;
  let dir: string | undefined;
  try {
    dir = await mkdtemp(join(tmpdir(), "soldy-quick-"));
    const file = join(dir, "reference");
    const signal = AbortSignal.timeout(120_000);
    const response = await openMedia(url, signal);
    const max = Math.min(byteLimit, limits[kind] * 1024 * 1024);
    const tooLarge = () =>
      new Error(
        max === limits[kind] * 1024 * 1024
          ? `Reference exceeds the ${limits[kind]} MiB ${kind} upload limit.`
          : `Reference exceeds the ${max}-byte ${kind} upload limit.`,
      );
    if (Number(response.headers["content-length"]) > max) {
      response.destroy();
      throw tooLarge();
    }
    const hash = createHash("sha256");
    let size = 0;
    await pipeline(
      response,
      new Transform({
        transform(chunk: Buffer, _encoding, done) {
          size += chunk.length;
          if (size > max) return done(tooLarge());
          hash.update(chunk);
          done(null, chunk);
        },
      }),
      createWriteStream(file),
      { signal },
    );
    if (!size) throw new Error("The reference file is empty.");
    const digest = hash.digest("hex");
    const ext = extname(url.pathname).toLowerCase();
    const name = `quick-${digest}${/^\.[a-z0-9]{1,8}$/.test(ext) ? ext : ""}`;
    return await use({ blob: await openAsBlob(file), name });
  } finally {
    active--;
    if (dir) await rm(dir, { recursive: true, force: true });
  }
}
