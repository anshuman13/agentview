import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../testing.js';

let home: string;
let personal: typeof import('./personal.js');
const dir = () => path.join(home, '.agentview', 'finance');
const file = () => path.join(dir(), 'personal.json');
const NOON = new Date(2026, 2, 3, 12).getTime();

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'personal-'));
  stubEnv('HOME', home);
  personal = await import('./personal.js');
});

afterAll(() => {
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

beforeEach(() => fs.rmSync(dir(), { recursive: true, force: true }));

describe('personal store', () => {
  it('starts empty and writes nothing on read', async () => {
    expect((await personal.personalData()).cash).toEqual([]);
    expect(fs.existsSync(file())).toBe(false);
  });

  it('writes a change to personal.json with the day snapshot and reads it back', async () => {
    const r = await personal.changePersonal({ kind: 'cash', name: 'Savings', balance: 100_000 }, NOON);
    expect(r.netWorth).toEqual({ cash: 100_000, investments: 0, equity: 0, pension: 0, total: 100_000 });
    const added = await personal.changePersonal({ kind: 'cash', name: 'savings', add: 50_000 }, NOON + 1000);
    expect(added.netWorth.total).toBe(150_000);
    const stored = JSON.parse(fs.readFileSync(file(), 'utf8'));
    expect(stored.cash).toEqual([{ id: 'c1', name: 'Savings', bank: '', balance: 150_000, asOf: '2026-03-03' }]);
    expect(stored.snapshots).toEqual([
      { day: '2026-03-03', cash: 150_000, investments: 0, equity: 0, pension: 0, total: 150_000 },
    ]);
    expect(await personal.personalData()).toEqual(stored);
  });

  it('counts the portfolio total as investments', async () => {
    fs.mkdirSync(dir(), { recursive: true });
    const holding = {
      accountId: 'U1',
      symbol: 'ABC',
      name: 'ABC',
      currency: 'NOK',
      quantity: 10,
      costLocal: 10_000,
      valueLocal: 20_000,
      valueNok: 20_000,
      day: '2026-03-01',
    };
    fs.writeFileSync(
      path.join(dir(), 'finance.json'),
      JSON.stringify({ accounts: [], holdings: [holding], txns: [], snapshots: [] }),
    );
    expect((await personal.changePersonal({ kind: 'pension', balance: 30_000 }, NOON)).netWorth).toMatchObject({
      investments: 20_000,
      pension: 30_000,
      total: 50_000,
    });
  });

  it('refuses a bad change and leaves the file alone', async () => {
    await personal.changePersonal({ kind: 'cash', name: 'Savings', balance: 1000 }, NOON);
    const before = fs.readFileSync(file(), 'utf8');
    await expect(personal.changePersonal({ kind: 'cash', name: 'Holiday', add: 10 }, NOON)).rejects.toThrow(
      'No cash account named Holiday. Accounts: Savings',
    );
    expect(fs.readFileSync(file(), 'utf8')).toBe(before);
  });

  it('keeps one snapshot per day', async () => {
    await personal.changePersonal({ kind: 'cash', name: 'Savings', balance: 1000 }, NOON);
    await personal.snapshotNetWorth(NOON + 86_400_000);
    await personal.snapshotNetWorth(NOON + 86_400_000 + 1000);
    expect((await personal.personalData()).snapshots.map((s) => s.day)).toEqual(['2026-03-03', '2026-03-04']);
  });
});

describe('importPayslips', () => {
  const fixtures = path.join(import.meta.dir, '..', '..', '..', 'shared', 'fixtures', 'payslips');
  const textDir = () => path.join(dir(), 'payslips', 'text');
  const copy = (names: string[]) => {
    fs.mkdirSync(textDir(), { recursive: true });
    for (const n of names) fs.copyFileSync(path.join(fixtures, n), path.join(textDir(), n));
  };

  it('imports payslips and annual statements from the default folder', async () => {
    copy(fs.readdirSync(fixtures));
    fs.writeFileSync(path.join(textDir(), 'notes.md'), 'ignored');
    const r = await personal.importPayslips({}, NOON);
    expect(r).toMatchObject({ added: 4, replaced: 0, skipped: 0, annual: 2, refused: [] });
    const d = await personal.personalData();
    expect(d.payslips.map((p) => p.month)).toEqual(['2026-03', '2026-04', '2026-06', '2026-07']);
    expect(d.annual.map((a) => a.year)).toEqual([2024, 2025]);
    expect(d.snapshots.map((s) => s.day)).toEqual(['2026-03-03']);
  });

  it('replaces re-imported months and annual years but keeps months edited by hand', async () => {
    copy(['2026-03.txt', '2026-04.txt', 'annual-2025.txt']);
    await personal.importPayslips({ path: textDir() }, NOON);
    await personal.changePersonal({ kind: 'payslip', month: '2026-03', gross: 1 }, NOON);
    const r = await personal.importPayslips({ path: textDir() }, NOON);
    expect(r).toMatchObject({ added: 0, replaced: 1, skipped: 1, annual: 1 });
    const d = await personal.personalData();
    expect(d.payslips.find((p) => p.month === '2026-03')?.gross).toBe(1);
    expect(d.annual).toHaveLength(1);
  });

  it('imports one file and lists the files it could not read', async () => {
    copy(['2026-06.txt']);
    fs.writeFileSync(path.join(textDir(), '2026-05.txt'), 'hello');
    expect(await personal.importPayslips({ path: path.join(textDir(), '2026-06.txt') }, NOON)).toMatchObject({
      added: 1,
      refused: [],
    });
    expect(await personal.importPayslips({ path: textDir() }, NOON)).toMatchObject({
      replaced: 1,
      refused: ['2026-05.txt'],
    });
  });

  it('refuses text that is not a payslip and a missing path', async () => {
    fs.mkdirSync(textDir(), { recursive: true });
    const other = path.join(textDir(), '2026-05.txt');
    fs.writeFileSync(other, 'hello');
    await expect(personal.importPayslips({ path: other }, NOON)).rejects.toThrow('Not an SD Worx payslip');
    await expect(personal.importPayslips({ path: path.join(home, 'nope') }, NOON)).rejects.toThrow(
      'No such file or folder',
    );
    expect(fs.existsSync(file())).toBe(false);
  });
});

// A one-page PDF of the given lines, encrypted with the standard RC4 40-bit handler under a user password.
function encryptedPdf(lines: string[], password: string): Buffer {
  const PAD = Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex');
  const padded = (p: string) => Buffer.concat([Buffer.from(p, 'latin1'), PAD]).subarray(0, 32);
  const md5 = (...b: Buffer[]) => createHash('md5').update(Buffer.concat(b)).digest();
  const rc4 = (key: Buffer, data: Buffer) => {
    const s = [...Array(256).keys()];
    for (let i = 0, j = 0; i < 256; i++) {
      j = (j + s[i] + key[i % key.length]) & 255;
      [s[i], s[j]] = [s[j], s[i]];
    }
    const out = Buffer.alloc(data.length);
    for (let k = 0, i = 0, j = 0; k < data.length; k++) {
      i = (i + 1) & 255;
      j = (j + s[i]) & 255;
      [s[i], s[j]] = [s[j], s[i]];
      out[k] = data[k] ^ s[(s[i] + s[j]) & 255];
    }
    return out;
  };
  const id = Buffer.alloc(16, 7);
  const perms = Buffer.alloc(4);
  perms.writeInt32LE(-4);
  const owner = rc4(md5(padded('owner')).subarray(0, 5), padded(password));
  const key = md5(padded(password), owner, perms, id).subarray(0, 5);
  const user = rc4(key, PAD);
  const content = rc4(
    md5(key, Buffer.from([4, 0, 0, 0, 0])).subarray(0, 10),
    Buffer.from(lines.map((l, i) => `BT /F1 9 Tf 40 ${780 - i * 12} Td (${l}) Tj ET`).join('\n'), 'latin1'),
  );
  const objs = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    Buffer.from(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    ),
    Buffer.concat([Buffer.from(`<< /Length ${content.length} >>\nstream\n`), content, Buffer.from('\nendstream')]),
    Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'),
    Buffer.from(`<< /Filter /Standard /V 1 /R 2 /O <${owner.toString('hex')}> /U <${user.toString('hex')}> /P -4 >>`),
  ];
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n')];
  let size = parts[0].length;
  const offsets = objs.map((o, i) => {
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), o, Buffer.from('\nendobj\n')]);
    parts.push(b);
    size += b.length;
    return size - b.length;
  });
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  parts.push(
    Buffer.from(
      `${xref}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Encrypt 6 0 R /ID [<${id.toString('hex')}> <${id.toString('hex')}>] >>\nstartxref\n${size}\n%%EOF\n`,
    ),
  );
  return Buffer.concat(parts);
}

describe('importPayslips from PDF', () => {
  const PASSWORD = 'made-up-secret-1234';
  const pdfDir = () => path.join(dir(), 'payslips');
  const writePdf = (name: string) => {
    const text = fs.readFileSync(
      path.join(import.meta.dir, '..', '..', '..', 'shared', 'fixtures', 'payslips', '2026-06.txt'),
      'utf8',
    );
    const lines = text
      .split('\n')
      .filter((l) => l && !l.startsWith('==='))
      .map((l) => l.replace(/[()\\]/g, '\\$&'));
    fs.mkdirSync(pdfDir(), { recursive: true });
    fs.writeFileSync(path.join(pdfDir(), name), encryptedPdf(lines, PASSWORD));
  };

  it('reads an encrypted PDF with the password and keeps the password nowhere', async () => {
    writePdf('2026-06.pdf');
    const r = await personal.importPayslips({ path: pdfDir(), password: PASSWORD }, NOON);
    expect(r).toMatchObject({ added: 1, refused: [] });
    const fromText = (await import('../../../shared/finance/personal.js')).parsePayslip(
      fs.readFileSync(
        path.join(import.meta.dir, '..', '..', '..', 'shared', 'fixtures', 'payslips', '2026-06.txt'),
        'utf8',
      ),
      '2026-06.txt',
    );
    if (!fromText) throw new Error('The payslip fixture did not parse');
    const stored = (await personal.personalData()).payslips[0];
    expect({ ...stored, source: '' }).toEqual({ ...fromText, source: '' });
    expect(JSON.stringify(r)).not.toContain(PASSWORD);
    expect(fs.readFileSync(file(), 'utf8')).not.toContain(PASSWORD);
    expect(
      fs
        .readdirSync(dir(), { recursive: true })
        .map(String)
        .filter((n) => !n.startsWith('payslips')),
    ).toEqual(['personal.json']);
  });

  it('refuses a PDF without a password or with a wrong one', async () => {
    writePdf('2026-06.pdf');
    const one = path.join(pdfDir(), '2026-06.pdf');
    await expect(personal.importPayslips({ path: one }, NOON)).rejects.toThrow('A PDF payslip needs password');
    await expect(personal.importPayslips({ path: one, password: 'wrong' }, NOON)).rejects.toThrow('Wrong PDF password');
    expect(fs.existsSync(file())).toBe(false);
  });
});
