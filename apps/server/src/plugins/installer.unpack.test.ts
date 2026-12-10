import { lstatSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { unpack } from './installer.js';
import { tempDir } from './packages.test-support.js';

// Hostile tarballs (tar 7 advisories) that pass the installer's filter: plain files only.

/** A ustar header block; `type` is the tar type flag ('0' file, '5' directory, 'x' PAX). */
function header(name: string, size: number, type = '0'): Buffer {
  const block = Buffer.alloc(512);
  block.write(name, 0, 100, 'utf8');
  block.write('0000644\0', 100);
  block.write('0000000\0', 108);
  block.write('0000000\0', 116);
  block.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
  block.write('00000000000\0', 136);
  block.write('        ', 148);
  block.write(type, 156);
  block.write('ustar\0', 257);
  block.write('00', 263);
  const sum = block.reduce((total, byte) => total + byte, 0);
  block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return block;
}

const padded = (data: Buffer) => Buffer.concat([data, Buffer.alloc((512 - (data.length % 512)) % 512)]);

/** One PAX record, `<length> key=value\n`, the length counting the whole record. */
function paxRecord(key: string, value: string): string {
  const body = ` ${key}=${value}\n`;
  let length = Buffer.byteLength(body) + 1;
  while (String(length).length + Buffer.byteLength(body) !== length) length++;
  return `${length}${body}`;
}

/** A file preceded by a PAX extended header holding `records`. */
function fileWithPax(records: string, name: string, content: string): Buffer {
  const pax = Buffer.from(records);
  return Buffer.concat([
    header('PaxHeader/entry', pax.length, 'x'),
    padded(pax),
    header(name, Buffer.byteLength(content)),
    padded(Buffer.from(content)),
  ]);
}

const tgz = (...parts: Buffer[]) => gzipSync(Buffer.concat([...parts, Buffer.alloc(1024)]));

describe('unpack, hostile tarballs', () => {
  it('reads a PAX record whole: a newline in its value cannot forge another field (GHSA-rgjp-p5j7-w36x)', async () => {
    // "17 path=evil.txt" is a valid record on its own; tar 7 split the comment at the newline
    // and renamed the file after it.
    const root = tempDir('dbk-unpack-');
    await unpack(tgz(fileWithPax(paxRecord('comment', 'hi\n17 path=evil.txt'), 'good.txt', 'hello')), root);
    expect(readdirSync(root)).toEqual(['good.txt']);
  });

  it('finishes on a file whose PAX linkpath is its own folder (GHSA-98v3-7xjr-fg83)', async () => {
    // tar 7 queued the file behind itself and never settled, so the upload never ended.
    const root = tempDir('dbk-unpack-');
    const data = tgz(
      header('a/', 0, '5'),
      fileWithPax(paxRecord('linkpath', 'a'), 'a/b', 'hello'),
      header('after.txt', 2),
      padded(Buffer.from('hi')),
    );
    const settled = unpack(data, root).then(
      () => 'resolved',
      () => 'rejected',
    );
    const hung = new Promise((resolve) => setTimeout(() => resolve('hung'), 5_000).unref());
    expect(await Promise.race([settled, hung])).not.toBe('hung');
    for (const name of readdirSync(root, { recursive: true })) {
      expect(lstatSync(`${root}/${String(name)}`).isSymbolicLink()).toBe(false);
    }
  });
});
