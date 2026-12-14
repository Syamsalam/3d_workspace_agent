'use strict';

const cp = require('node:child_process');
const fs = require('node:fs');
const { syncBuiltinESMExports } = require('node:module');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const scratch = tmpdir();
const ceiling = 1600000;
const piped = entry => entry === 'pipe' || entry === 'overlapped';

function captureSlots(stdio) {
  if (stdio == null || piped(stdio)) return ['pipe', 'pipe', 'pipe'];
  if (!Array.isArray(stdio)) return null;
  return Array.from({ length: Math.max(stdio.length, 3) }, (_, index) => stdio[index] ?? (index < 3 ? 'pipe' : 'ignore'));
}

function readCapture(fd, size) {
  const buffer = Buffer.alloc(size);
  let used = 0;
  while (used < size) {
    const count = fs.readSync(fd, buffer, used, size - used, used);
    if (count === 0) break;
    used += count;
  }
  return buffer.subarray(0, used);
}

function withCapturedStdio(method) {
  const native = cp[method];
  return function (...args) {
    const index = method === 'execSync' ? 1 : Array.isArray(args[1]) || (args[1] == null && args.length >= 3) ? 2 : 1;
    const options = args[index] ?? {};
    if (typeof options !== 'object') return native.apply(this, args);
    const stdio = captureSlots(options.stdio);
    if (!stdio?.some(piped)) return native.apply(this, args);
    const encoding = Buffer.isEncoding(options.encoding) ? options.encoding : null;
    const directory = fs.mkdtempSync(join(scratch, 'stdio-'));
    const files = [];
    try {
      const forwarded = { ...options, stdio };
      for (let slot = 0; slot < stdio.length; slot++) {
        if (!piped(stdio[slot])) continue;
        const path = join(directory, String(slot));
        if (slot === 0) {
          const input = options.input ?? '';
          const data = ArrayBuffer.isView(input) ? Buffer.from(input.buffer, input.byteOffset, input.byteLength) : input;
          fs.writeFileSync(path, data, { encoding: encoding ?? 'utf8', flag: 'wx' });
          delete forwarded.input;
        }
        const fd = fs.openSync(path, slot === 0 ? 'r' : 'wx+');
        files.push({ slot, fd }); stdio[slot] = fd;
      }
      args[index] = forwarded;
      let result, failure;
      try { result = native.apply(this, args); }
      catch (error) { if (!Array.isArray(error.output)) throw error; failure = error; }
      const spawned = method === 'spawnSync' ? result : failure;
      if (spawned && !Array.isArray(spawned.output)) return result;
      const output = spawned?.output ?? Array(stdio.length).fill(null);
      let remaining = Math.min(ceiling, options.maxBuffer === 0 ? ceiling : Math.floor(options.maxBuffer ?? 1024 * 1024));
      let overflow = false;
      for (const { slot, fd } of files) {
        if (slot === 0) continue;
        const size = fs.fstatSync(fd).size;
        const chunk = readCapture(fd, Math.min(size, remaining));
        remaining -= chunk.length; overflow ||= chunk.length < size;
        output[slot] = encoding ? chunk.toString(encoding) : chunk;
      }
      const streams = { output, stdout: output[1], stderr: output[2] };
      if (spawned) Object.assign(spawned, streams);
      if (method !== 'spawnSync' && options.stdio == null && output[2]?.length) process.stderr.write(output[2]);
      if (overflow) {
        const error = Object.assign(new Error(`${method}: output exceeded maxBuffer`), { code: 'ENOBUFS', ...streams });
        if (method === 'spawnSync') result.error ??= error; else throw error;
      }
      if (failure) throw failure;
      return method === 'spawnSync' ? result : output[1] ?? result;
    } finally {
      try { for (const { fd } of files) fs.closeSync(fd); }
      finally { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 2 }); }
    }
  };
}

for (const method of ['spawnSync', 'execFileSync', 'execSync']) cp[method] = withCapturedStdio(method);
syncBuiltinESMExports();