// Must be the FIRST import of every test file: points the server at a throwaway
// storage directory so tests never read/overwrite the real klipin_db.json or clips.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'klipin-test-'));
process.env.NODE_ENV = 'test';
process.env.KLIPIN_STORAGE_DIR = root;
delete process.env.KLIPIN_UPLOAD_DIR;
delete process.env.KLIPIN_CLIPS_DIR;
delete process.env.KLIPIN_TEMP_DIR;
process.on('exit', () => {
  try {
    fs.rmSync(root, { recursive: true, force: true });
  } catch {}
});
export const TEST_STORAGE_ROOT = root;
