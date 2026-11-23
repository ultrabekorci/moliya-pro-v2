import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { MAX_UNZIPPED_BYTES, unzip } from '../src/server/import/xlsx';

/** Bitta (siqilgan) fayldan iborat minimal ZIP. */
function zipOf(name: string, content: Buffer): Buffer {
  const nameBytes = Buffer.from(name, 'utf8');
  const data = deflateRawSync(content);

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(content.length, 22);
  local.writeUInt16LE(nameBytes.length, 26);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(content.length, 24);
  central.writeUInt16LE(nameBytes.length, 28);
  central.writeUInt32LE(0, 42);

  const localPart = Buffer.concat([local, nameBytes, data]);
  const centralPart = Buffer.concat([central, nameBytes]);

  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(centralPart.length, 12);
  end.writeUInt32LE(localPart.length, 16);

  return Buffer.concat([localPart, centralPart, end]);
}

describe('unzip', () => {
  it('oddiy faylni ochadi', () => {
    const files = unzip(zipOf('a.xml', Buffer.from('<salom/>')));
    expect(files.get('a.xml')?.toString()).toBe('<salom/>');
  });

  it('juda katta ochiladigan faylni (zip-bomba) rad etadi', () => {
    const bomb = zipOf('bomb.xml', Buffer.alloc(MAX_UNZIPPED_BYTES + 1024));
    // Siqilgani kichkina — chegara aynan ochilganda ishlashi kerak.
    expect(bomb.length).toBeLessThan(1024 * 1024);
    expect(() => unzip(bomb)).toThrowError(/juda katta/);
  });
});
