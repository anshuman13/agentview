// Moves ~/.agentview to ~/.mekk. Each process imports this first, before anything reads the folder.
import { lstatSync, readdirSync, renameSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { errText } from '../util.js';
import { MEKK_DIR, OLD_DIR } from '../workspace/mekk.js';
// Refuses a test that runs in the real home folder.
import './json.js';

const look = (file: string) => lstatSync(file, { throwIfNoEntry: false });
const isDir = (file: string) => Boolean(look(file)?.isDirectory());
const say = (text: string) => process.stderr.write(`mekk: ${text}\n`);

function link(target: string, at: string) {
  try {
    symlinkSync(target, at);
  } catch (err) {
    say(`no link at ${at}: ${errText(err)}`);
  }
}

// Claude Code finds a chat by the real path of its folder, so the chats of the moved folders get a link there too.
function linkChats(home: string, from: string, to: string) {
  const slug = (dir: string) => dir.replace(/[^a-zA-Z0-9]/g, '-');
  for (const account of readdirSync(home).filter((n) => n.startsWith('.claude')))
    for (const sub of ['', '/codex-work', '/codex-personal']) {
      const projects = path.join(home, account, 'projects');
      const at = path.join(projects, slug(to + sub));
      if (isDir(path.join(projects, slug(from + sub))) && !look(at)) link(slug(from + sub), at);
    }
}

// One rename, so of two processes that start together one moves the folder and the other finds it moved. The link keeps
// the agent host that is still running, its socket and the launchd logs working.
export function moveHome(home: string) {
  const from = path.join(home, OLD_DIR);
  const to = path.join(home, MEKK_DIR);
  if (!isDir(from)) return;
  try {
    // Replaces an empty folder and fails on one with files.
    renameSync(from, to);
  } catch (err) {
    // Going on without the folder would start on empty state.
    if (!isDir(to)) throw err;
    if (isDir(from)) say(`${from} and ${to} both have files, using ${to}`);
    return;
  }
  link(MEKK_DIR, from);
  const last = `${from}-last.json`;
  if (look(last)?.isFile() && !look(`${to}-last.json`)) {
    renameSync(last, `${to}-last.json`);
    link(`${MEKK_DIR}-last.json`, last);
  }
  linkChats(home, from, to);
  say(`moved ${from} to ${to}`);
}

moveHome(os.homedir());
