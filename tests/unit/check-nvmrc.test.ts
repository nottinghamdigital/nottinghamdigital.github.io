import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// scripts/check-nvmrc.sh guards every workflow's setup-node, which would
// otherwise accept nightlies, RCs, ranges and even JSON from .nvmrc. Run with
// plain `sh` (dash on the Ubuntu runners), as the workflows do.
const script = path.resolve('scripts/check-nvmrc.sh');
const dir = mkdtempSync(path.join(tmpdir(), 'nvmrc-'));

function check(content: string) {
	const file = path.join(dir, '.nvmrc');
	writeFileSync(file, content);
	const res = spawnSync('sh', [script, file], { encoding: 'utf8' });
	return { code: res.status, out: `${res.stdout}${res.stderr}` };
}

describe('check-nvmrc.sh', () => {
	it('passes the committed .nvmrc', () => {
		const res = spawnSync('sh', [script], { encoding: 'utf8' });
		expect(res.status).toBe(0);
		expect(readFileSync('.nvmrc', 'utf8').trim()).toMatch(/^\d+$/);
	});

	it.each(['22', '24', '26', '26\n', '28'])('accepts the even LTS major %j', (v) => {
		expect(check(v).code).toBe(0);
	});

	it.each([
		['nightly', 'nightly'],
		['26-nightly', 'nightly'],
		['rc', '26.0.0-rc.1'],
		['v8-canary', 'v8-canary'],
		['lts alias', 'lts/*'],
		['latest', 'latest'],
		['node alias', 'node'],
		['exact version', '26.13.1'],
		['v-prefixed', 'v26'],
		['range', '>=22'],
		['JSON / Volta extends', '{"volta":{"extends":"/etc/passwd"}}'],
		['TOML (mise)', '[tools]\nnode = "nightly"\n'],
		['second line', '26\n27'],
		['blank trailing line', '26\n\n'],
		['CRLF', '26\r\n'],
		['leading space', ' 26'],
		['leading zero', '026'],
		['empty', ''],
		['absurd major', '1000'],
	])('rejects %s', (_, v) => {
		const { code, out } = check(v);
		expect(code).toBe(1);
		expect(out).toContain('::error');
	});

	it('rejects an odd (Current) major and one below the floor, saying why', () => {
		expect(check('25')).toMatchObject({ code: 1 });
		expect(check('25').out).toContain('Current (odd)');
		expect(check('20').out).toContain('below the supported minimum');
	});

	it.each([
		['a backslash escape', String.raw`x\n::add-mask::secret`],
		['a raw newline', 'x\n::add-mask::secret'],
		['a carriage return', 'x\r::add-mask::secret'],
	])('cannot smuggle a workflow command through %s in rejected content', (_, v) => {
		const { code, out } = check(v);
		expect(code).toBe(1);
		const lines = out.trimEnd().split('\n');
		expect(lines).toHaveLength(1);
		expect(lines[0]).toMatch(/^::error /);
		expect(out).not.toContain('::add-mask::');
	});

	it('fails when the file is missing', () => {
		const res = spawnSync('sh', [script, path.join(dir, 'nope')], { encoding: 'utf8' });
		expect(res.status).toBe(1);
	});
});
