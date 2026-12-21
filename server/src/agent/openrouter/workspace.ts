import { execFile } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { STATE_DIR } from '../../config.js';

// Use directory descriptors throughout. Node's path-based rename cannot pin the approved parent.
const helper = String.raw`
import json, os, stat, sys, secrets, hashlib
req=json.load(sys.stdin)
root=req['root']
directory=os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW
parent=os.open('/',directory)
for part in root.strip('/').split('/'):
    parent=os.open(part,directory,dir_fd=parent)
def identity(fd):
    s=os.fstat(fd)
    return [str(s.st_dev),str(s.st_ino)]
if identity(parent)!=req['identity']:
    sys.exit(1)
op=req['op']
if op=='pwd':
    os.fchdir(parent)
    os.execve('/bin/sh',['sh','-c','pwd'],{})
parts=req['path'].split('/')
for part in parts[:-1]:
    parent=os.open(part,directory,dir_fd=parent)
name=parts[-1]
fd=os.open(name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=parent)
s=os.fstat(fd)
if not stat.S_ISREG(s.st_mode) or s.st_nlink!=1 or s.st_size>262144:
    sys.exit(1)
data=os.read(fd,262145)
if len(data)!=s.st_size or b'\0' in data:
    sys.exit(1)
text=data.decode()
stamp=identity(parent)+identity(fd)+[hashlib.sha256(data).hexdigest()]
if op=='snapshot':
    print(json.dumps(stamp))
elif op=='edit':
    if stamp!=req['stamp'] or text.count(req['old_string'])!=1:
        sys.exit(1)
    out=text.replace(req['old_string'],req['new_string'],1).encode()
    if len(out)>262144:
        sys.exit(1)
    tmp='.edit-'+secrets.token_hex(16)
    dest=os.open(tmp,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600,dir_fd=parent)
    try:
        with os.fdopen(dest,'wb') as f:
            f.write(out)
            os.fchmod(f.fileno(),s.st_mode & 0o777)
        if os.stat(name,dir_fd=parent,follow_symlinks=False)!=s:
            sys.exit(1)
        os.replace(tmp,name,src_dir_fd=parent,dst_dir_fd=parent)
    finally:
        try: os.unlink(tmp,dir_fd=parent)
        except FileNotFoundError: pass
    print('Edited')
elif op=='lines':
    os.lseek(fd,0,0)
    os.dup2(fd,0)
    os.execve('/bin/sh',['sh','-c','exec /usr/bin/wc -l'],{})
elif op=='search':
    print('\n'.join(str(i)+': '+line for i,line in enumerate(text.splitlines(),1) if req['pattern'] in line))
else:
    sys.stdout.write(text)
`;

export function workspace(cwd: string) {
  const root = realpathSync(cwd);
  const { dev, ino } = statSync(root, { bigint: true });
  const identity = [String(dev), String(ino)];
  return (op: string, path: string, signal: AbortSignal, options: Record<string, unknown> = {}) =>
    new Promise<string>((resolve, reject) => {
      signal.throwIfAborted();
      const state = realpathSync(STATE_DIR);
      const target = `${root}/${path}`;
      const checked = /^\.agentview\/specs\/[^/]+\.md$/.test(path) ? `${root}/${path.slice(17)}` : target;
      if (
        root === '/' ||
        target.startsWith(`${state}/`) ||
        /\/(?:\.agentview|openrouter-private|\.ssh|\.aws|\.claude|\.codex)(?:\/|$)/i.test(checked)
      )
        throw new Error('Protected workspace');
      const child = execFile(
        '/usr/bin/python3',
        ['-I', '-S', '-c', helper],
        { cwd: '/', env: {}, encoding: 'utf8', maxBuffer: 32000, timeout: 5000, killSignal: 'SIGKILL' },
        (error, out) => {
          signal.removeEventListener('abort', stop);
          if (error) reject(new Error('Workspace operation failed'));
          else resolve(out);
        },
      );
      function stop() {
        child.kill('SIGKILL');
      }
      signal.addEventListener('abort', stop, { once: true });
      child.stdin?.on('error', () => stop()).end(JSON.stringify({ root, identity, op, path, ...options }));
    });
}

// Commits tracked changes with hooks, signing and fsmonitor off: hook files are repo content the model can edit.
export function gitCommit(cwd: string, message: string, signal: AbortSignal) {
  const root = realpathSync(cwd);
  const git = (args: string[]) =>
    new Promise<string>((resolve, reject) =>
      execFile(
        '/usr/bin/git',
        ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'commit.gpgSign=false', ...args],
        {
          cwd: root,
          env: { HOME: homedir(), PATH: '/usr/bin:/bin', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1' },
          encoding: 'utf8',
          maxBuffer: 32000,
          timeout: 20000,
          killSignal: 'SIGKILL',
          signal,
        },
        (error, out) => (error ? reject(new Error('Commit failed')) : resolve(out.trim())),
      ),
    );
  return git(['commit', '-a', '-q', '--no-verify', '-m', message]).then(() => git(['rev-parse', '--short', 'HEAD']));
}
