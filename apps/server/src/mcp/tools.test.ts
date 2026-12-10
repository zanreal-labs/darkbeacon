import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { NotFoundError } from '@darkbeacon/core';
import { toolFailure } from './tools.js';

describe('toolFailure', () => {
  it('never passes the text of an unexpected error (a database error) to the caller', () => {
    const raw = new Error('duplicate key value violates unique constraint "signatures_pkey"');
    expect(toolFailure(raw)).toEqual({ isError: true, content: [{ type: 'text', text: 'Internal error' }] });
    expect(toolFailure('invalid byte sequence for encoding "UTF8": 0x00').content[0]!.text).toBe(
      'Internal error',
    );
  });

  it('says what was wrong for refusals and invalid input', () => {
    expect(toolFailure(new NotFoundError('Map')).content[0]!.text).toMatch(/Map/);
    const invalid = z.object({ name: z.string().max(2) }).safeParse({ name: 'long' }).error!;
    expect(toolFailure(invalid).content[0]!.text).toMatch(/^Invalid input: name: /);
  });
});
