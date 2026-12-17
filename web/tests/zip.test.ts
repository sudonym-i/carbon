import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { zip } from '../files/zip';

it('writes an archive that other programs can read', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'carbon-zip-'));
  try {
    const bytes = (s: string) => new TextEncoder().encode(s);
    const file = join(dir, 'notes.zip');
    writeFileSync(file, await zip([{ path: 'Résumé.typ', bytes: bytes('= Été') }, { path: 'a/empty.typ', bytes: bytes('') }]));
    // Python checks the checksums as it reads.
    const read = 'import json, sys, zipfile; z = zipfile.ZipFile(sys.argv[1]); print(json.dumps({n: z.read(n).decode() for n in z.namelist()}))';
    expect(JSON.parse(execFileSync('python3', ['-c', read, file], { encoding: 'utf8' }))).toEqual({ 'Résumé.typ': '= Été', 'a/empty.typ': '' });
  } finally {
    rmSync(dir, { recursive: true });
  }
});
