import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { ApkVersion } from '../../../../shared/protocol.js';
import { STATE_DIR } from '../../config.js';
import { log } from '../../log.js';

type Build = { versionCode: number; versionName: string | null; commit: string | null };
// url: the Mac that has the build, null for this one.
type Source = { url: string | null; build: Build | null; building: boolean };

type ShareDeps = {
  apk: string;
  building: () => boolean;
  peers: () => Promise<string[]>;
  // Sends app_update to the phones connected here.
  tell: () => unknown;
  // Holds the APK last fetched from another Mac.
  dir: string;
  now: () => number;
  askLimit: number;
  fetchLimit: number;
};

const KEEP = 30_000;
const text = (v: unknown) => (typeof v === 'string' ? v.slice(0, 200) : null);

function parseBuild(v: unknown): Build | null {
  const j = (v ?? {}) as Partial<ApkVersion>;
  if (!Number.isSafeInteger(j.versionCode) || Number(j.versionCode) <= 0) return null;
  return { versionCode: Number(j.versionCode), versionName: text(j.versionName), commit: text(j.commit) };
}

// Only a Mac with the signing key builds the phone app, and the phone asks only the Mac it is connected to, so each
// Mac answers with the newest build among itself and its peers. A question between Macs carries ?peer=1 and is
// answered from the Mac's own dist/, so Macs never ask each other in a circle.
export function apkShare(over: Pick<ShareDeps, 'apk' | 'building' | 'peers' | 'tell'> & Partial<ShareDeps>) {
  const d: ShareDeps = {
    dir: path.join(STATE_DIR, 'apk-peer'),
    now: Date.now,
    askLimit: 3_000,
    // Under the 60 s the phone waits for the first byte.
    fetchLimit: 50_000,
    ...over,
  };
  let kept: { at: number; sources: Promise<Source[]> } | undefined;
  let fetching: { key: string; file: Promise<string> } | undefined;
  // The version last given to a phone: an older APK is never served after it.
  let reported = 0;

  // AgentView.json is written by android/build.sh next to the APK; an APK without it is from before in-app updates.
  async function own(): Promise<Source> {
    const meta = Bun.file(path.join(path.dirname(d.apk), 'AgentView.json'));
    const there = (await Bun.file(d.apk).exists()) && (await meta.exists());
    return { url: null, build: there ? parseBuild(await meta.json().catch(() => null)) : null, building: d.building() };
  }

  async function ask(url: string): Promise<Source> {
    try {
      const res = await fetch(`${url}/api/apk/version?peer=1`, {
        redirect: 'error',
        signal: AbortSignal.timeout(d.askLimit),
      });
      if (!res.ok || Number(res.headers.get('content-length') ?? 0) > 4096) throw new Error(`status ${res.status}`);
      const j = (await res.json()) as Partial<ApkVersion>;
      return { url, build: parseBuild(j), building: j.building === true };
    } catch {
      // A Mac that is asleep or offline has no build to offer.
      return { url, build: null, building: false };
    }
  }

  function others() {
    if (!kept || d.now() - kept.at > KEEP) {
      const sources = d
        .peers()
        .catch(() => [])
        .then((urls) => Promise.all(urls.map(ask)));
      kept = { at: d.now(), sources };
    }
    return kept.sources;
  }

  // Newest first; the sort is stable, so this Mac's own build wins a tie.
  async function builds() {
    const [mine, rest] = await Promise.all([own(), others()]);
    const sources = [mine, ...rest];
    const found = sources.flatMap(({ url, build }) => (build ? [{ url, build }] : []));
    return {
      found: found.sort((a, b) => b.build.versionCode - a.build.versionCode),
      building: sources.some((s) => s.building),
    };
  }

  async function version(peer: boolean): Promise<ApkVersion> {
    const none = { versionCode: null, versionName: null, commit: null };
    if (peer) {
      const mine = await own();
      return { ...(mine.build ?? none), building: mine.building };
    }
    const { found, building } = await builds();
    reported = found[0]?.build.versionCode ?? 0;
    return { ...(found[0]?.build ?? none), building };
  }

  // Bun sends a streamed body without a content length, which the phone needs for its progress, so the APK is
  // written to disk first and served as a file.
  async function download(url: string, file: string) {
    const res = await fetch(`${url}/api/app.apk?peer=1`, {
      redirect: 'error',
      signal: AbortSignal.timeout(d.fetchLimit),
    });
    if (!res.ok) throw new Error(`status ${res.status}`);
    mkdirSync(d.dir, { recursive: true });
    const part = `${file}.part`;
    const size = await Bun.write(part, res);
    const expected = Number(res.headers.get('content-length'));
    if (!size || (expected && size !== expected)) throw new Error(`got ${size} of ${expected} bytes`);
    for (const old of readdirSync(d.dir)) if (old !== path.basename(part)) rmSync(path.join(d.dir, old));
    renameSync(part, file);
    return file;
  }

  async function fromPeer(url: string, { versionCode, commit }: Build) {
    const key = `${versionCode}-${commit?.replace(/\W/g, '') ?? 'none'}.apk`;
    const file = path.join(d.dir, key);
    if (await Bun.file(file).exists()) return file;
    if (fetching?.key !== key) {
      const job = { key, file: download(url, file) };
      fetching = job;
      const done = () => {
        if (fetching === job) fetching = undefined;
      };
      job.file.then(done, done);
    }
    return fetching.file.catch((err) => {
      log('apk', `download from ${url} failed`, err);
      return null;
    });
  }

  // The newest APK that can be had, and never one older than what a phone was told.
  async function newest(found: { url: string | null; build: Build }[]) {
    for (const { url, build } of found.filter((f) => f.build.versionCode >= reported)) {
      const file = url ? await fromPeer(url, build) : d.apk;
      if (file) return file;
    }
    return null;
  }

  // The path of the APK to serve, or why there is none.
  async function file(peer: boolean): Promise<{ file: string } | { status: number; error: string }> {
    const none = { status: 404, error: 'no phone app build here' };
    if (peer) return (await own()).build ? { file: d.apk } : none;
    const { found } = await builds();
    const file = await newest(found);
    if (file) return { file };
    kept = undefined;
    if (!found.length && !reported) return none;
    return { status: 503, error: 'the Mac with the phone app build does not answer' };
  }

  // Another Mac finished a build. It is asked again when a phone asks here, never passed on to more Macs.
  function peerBuilt() {
    kept = undefined;
    d.tell();
  }

  async function built() {
    d.tell();
    const urls = await d.peers().catch(() => []);
    await Promise.all(
      urls.map((url) =>
        fetch(`${url}/api/apk/built`, { method: 'POST', signal: AbortSignal.timeout(10_000) }).catch(() => {
          // A Mac that is offline finds the build when a phone asks it.
        }),
      ),
    );
  }

  return { version, file, peerBuilt, built };
}
