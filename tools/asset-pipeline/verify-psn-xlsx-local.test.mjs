import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSyntheticXlsx } from '../../app/src/manual/xlsx-gameplay.ts';
import { sanitizeVerifyError } from '../verify-psn-xlsx-local.mjs';

const here = resolve(fileURLToPath(new URL('.', import.meta.url)));
const cliPath = resolve(here, '..', 'verify-psn-xlsx-local.mjs');

const ALLOWED_OK_KEYS = [
  'earliestMonth',
  'fileBytes',
  'ignoredFinancialOrStars',
  'ignoredSheetCount',
  'latestMonth',
  'monthCount',
  'sessionRowCount',
  'status',
  'totalHours',
  'totalSeconds',
  'uniqueTitleCount',
];

function makeScratchDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'godyssey-psn-verify-'));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function runVerifier(args) {
  return spawnSync(process.execPath, [cliPath, ...args], {
    windowsHide: true,
    encoding: 'utf8',
    timeout: 30_000,
  });
}

function assertStrictlyRedacted(res, forbiddenMarkers) {
  const combined = `${res.stdout ?? ''}\n${res.stderr ?? ''}`;
  const lowerCombined = combined.toLowerCase();
  for (const marker of forbiddenMarkers) {
    assert.equal(
      combined.includes(marker),
      false,
      `Output leaked sensitive marker "${marker}":\n${combined}`,
    );
    assert.equal(
      lowerCombined.includes(marker.toLowerCase()),
      false,
      `Output leaked case-variant sensitive marker "${marker}":\n${combined}`,
    );
  }
}

test('uses only approved status codes and static hints for the PSN preflight', () => {
  const unsafe = { name: 'XlsxError', code: 'PRIVATE_CELL_VALUE', message: 'SECRET_TITLE_ALPHA' };
  assert.deepEqual(sanitizeVerifyError(unsafe), { status: 'error', code: 'UNKNOWN_XLSX_ERROR', message: '工作簿结构校验未通过。' });
  for (const code of ['AMBIGUOUS_WORKSHEET', 'INVALID_GAMEPLAY_CELL', 'FORBIDDEN_SECTION', 'DURATION_UNIT_REQUIRED',
    'DUPLICATE_GAMEPLAY_SHEET', 'DUPLICATE_COLUMN', 'DUPLICATE_CELL', 'DUPLICATE_ROW', 'EMPTY_GAMEPLAY']) {
    const result = sanitizeVerifyError({ ...unsafe, code });
    assert.equal(result.code, code);
    assert.doesNotMatch(result.message, /结构校验未通过|SECRET_TITLE_ALPHA/);
  }
});

test('structure-only offers enum hints without printing file, title, identifier, dates, minutes or counts', async t => {
  const dir = makeScratchDir(t);
  const input = join(dir, 'MY_PRIVATE_FILENAME.xlsx');
  const bytes = await buildSyntheticXlsx([
    { name: 'Gameplay Online', rows: [
      ['Name', 'Date Of Play', 'Session Duration', 'Concept ID', 'Platform', 'Time Zone'],
      ['SECRET_TITLE_ALPHA', '2025-02-28', '38484', 'SYNTHETIC998877', 'PS4', 'Test/Canary'],
      ['SECRET_TITLE_ALPHA', '2025-03-03', '77777', 'SYNTHETIC998877', 'PS5', 'Test/Canary']
    ] },
    { name: 'PRIVATE_COMPANION', rows: [['SECRET_ORDER']] }
  ]);
  writeFileSync(input, bytes);
  for (const json of [true, false]) {
    const result = runVerifier(['--file', input, '--structure-only', ...(json ? ['--json'] : [])]);
    assert.equal(result.status, 0);
    assertStrictlyRedacted(result, [dir, 'MY_PRIVATE_FILENAME', 'SECRET_TITLE_ALPHA', '2025', 'PRIVATE_COMPANION',
      '38484', '77777', 'SYNTHETIC998877', 'Test/Canary', 'SECRET_ORDER', 'sessionRowCount', 'monthCount', 'fileBytes']);
    if (json) {
      const report = JSON.parse(result.stdout);
      assert.deepEqual(Object.keys(report).sort(), ['status', 'structure']);
      assert.equal(report.structure.reuse.conceptId, 'acrossMonths');
      assert.equal(report.structure.offsets, 'none');
      assert.equal(report.structure.columns.zone, 'filled');
    } else {
      assert.match(result.stdout, /同名同号跨月出现/);
      assert.match(result.stdout, /PS4.*PS5/);
    }
  }
  assert.deepEqual(readFileSync(input), Buffer.from(bytes));
});

test('mixed columns and ambiguous playtime stop before reporting any user facts', async t => {
  const dir = makeScratchDir(t);
  for (const [code, name, extra, units, hint] of [
    ['FORBIDDEN_SECTION', 'sheet', ['Order ID'], '00:05:00', /交易/],
    ['DURATION_UNIT_REQUIRED', 'units', [], '53871', /单位/],
  ]) {
    const input = join(dir, name + '.xlsx');
    const bytes = await buildSyntheticXlsx([{ name: 'Gameplay Online', rows: [
      ['Name', 'Date Of Play', 'Session Duration', ...extra],
      ['SECRET_TITLE_ALPHA', '2026-01-03', units, ...(extra.length ? ['ORD_999888'] : [])]
    ] }]);
    writeFileSync(input, bytes);
    const result = runVerifier(['--file', input, '--json']);
    assert.equal(result.status, 1);
    assertStrictlyRedacted(result, ['SECRET_TITLE_ALPHA', 'ORD_999888', '2026-01-03', units, input]);
    const data = JSON.parse(result.stdout);
    assert.deepEqual(Object.keys(data).sort(), ['code', 'message', 'status']);
    assert.equal(data.code, code);
    assert.match(data.message, hint);
    assert.deepEqual(readFileSync(input), Buffer.from(bytes));
  }
});

test('verifies multi-sheet PSN .xlsx with exact stats while redacting SECRET_TITLE_ALPHA, ORD_999888, timestamps, and paths', async t => {
  const dir = makeScratchDir(t);
  const xlsxBytes = await buildSyntheticXlsx([
    {
      name: 'Transaction Detail',
      rows: [
        ['Order Number', 'Product Name', 'Total'],
        ['ORD_999888', 'SECRET_TITLE_ALPHA Collector Edition', '568.00 HKD'],
      ],
    },
    {
      name: 'Gameplay Online',
      rows: [
        ['Name', 'Date Of Play', 'Session Duration', 'Total Session'],
        ['SECRET_TITLE_ALPHA', '2026-08-15 20:30:45', '01:30:00', '1'],
        ['  secret_title_alpha  ', '2026-09-02T14:22:19Z', '00:45:00', '2'],
        ['SECRET_TITLE_OMEGA', '2026/11/19', '00:15:00', '1'],
      ],
    },
    {
      name: 'Stars',
      rows: [
        ['Campaign', 'Points', 'Linked Order'],
        ['SECRET_STARS_CAMPAIGN', '1250', 'ORD_999888'],
      ],
    },
  ]);

  // 文件名中也故意嵌入敏感标记，验证 CLI 绝不回显输入路径或文件名
  const xlsxPath = join(dir, 'sony_export_ORD_999888.xlsx');
  writeFileSync(xlsxPath, xlsxBytes);
  const digestBefore = createHash('sha256').update(readFileSync(xlsxPath)).digest('hex');
  const mtimeBefore = statSync(xlsxPath).mtimeMs;

  const forbidden = [
    'SECRET_TITLE_ALPHA',
    'SECRET_TITLE_OMEGA',
    'ORD_999888',
    'SECRET_STARS_CAMPAIGN',
    '568.00',
    '1250',
    'Transaction Detail',
    '2026-08-15',
    '20:30:45',
    '2026-09-02',
    '14:22:19',
    '2026/11/19',
    '2026-11-19',
    xlsxPath,
    'sony_export_',
  ];

  // 1. JSON 模式验证
  const jsonRes = runVerifier(['--file', xlsxPath, '--json']);
  assert.equal(jsonRes.status, 0, `${jsonRes.stdout}\n${jsonRes.stderr}`);
  assert.equal(jsonRes.stderr, '');
  assertStrictlyRedacted(jsonRes, forbidden);

  const report = JSON.parse(jsonRes.stdout);
  assert.deepEqual(Object.keys(report).sort(), ALLOWED_OK_KEYS);
  assert.equal(report.status, 'ok');
  assert.equal(report.fileBytes, xlsxBytes.byteLength);
  assert.equal(report.sessionRowCount, 3);
  assert.equal(report.uniqueTitleCount, 2);
  assert.equal(report.earliestMonth, '2026-08');
  assert.equal(report.latestMonth, '2026-11');
  assert.equal(report.monthCount, 3);
  assert.equal(report.totalSeconds, 9000);
  assert.equal(report.totalHours, 2.5);
  assert.equal(report.ignoredSheetCount, 2);
  assert.equal(report.ignoredFinancialOrStars, true);

  // 2. 终端纯文本模式验证
  const textRes = runVerifier(['--file', xlsxPath]);
  assert.equal(textRes.status, 0, `${textRes.stdout}\n${textRes.stderr}`);
  assert.equal(textRes.stderr, '');
  assertStrictlyRedacted(textRes, forbidden);
  assert.match(textRes.stdout, /status: ok/);
  assert.match(textRes.stdout, /uniqueTitleCount: 2/);
  assert.match(textRes.stdout, /2026-08 \.\. 2026-11 \(3 months\)/);
  assert.match(textRes.stdout, /totalSeconds: 9000/);
  assert.match(textRes.stdout, /totalHours: 2\.5/);
  assert.match(textRes.stdout, /ignoredSheetCount: 2/);
  assert.match(textRes.stdout, /ignoredFinancialOrStars: true/);

  // 3. 验证原文件零写改
  const digestAfter = createHash('sha256').update(readFileSync(xlsxPath)).digest('hex');
  const mtimeAfter = statSync(xlsxPath).mtimeMs;
  assert.equal(digestAfter, digestBefore);
  assert.equal(mtimeAfter, mtimeBefore);
});

test('never echoes raw cell values or titles when XlsxError is thrown on malformed cells or missing sheets', async t => {
  const dir = makeScratchDir(t);

  // 情况 A：时长单元格误填敏感订单号与作品名（底层 XlsxError.message 含原始值，CLI 必须剥离只报 code 与通用提示）
  const badDurationBytes = await buildSyntheticXlsx([
    {
      name: 'Gameplay Online',
      rows: [
        ['Name', 'Date Of Play', 'Session Duration'],
        ['SECRET_TITLE_ALPHA', '2026-08-15', 'ORD_999888_SECRET_TITLE_ALPHA'],
      ],
    },
  ]);
  const badDurPath = join(dir, 'bad-dur-ORD_999888.xlsx');
  writeFileSync(badDurPath, badDurationBytes);

  for (const extra of [['--json'], []]) {
    const res = runVerifier(['--file', badDurPath, ...extra]);
    assert.equal(res.status, 1);
    assertStrictlyRedacted(res, ['SECRET_TITLE_ALPHA', 'ORD_999888', badDurPath]);
    if (extra.includes('--json')) {
      const errJson = JSON.parse(res.stdout);
      assert.deepEqual(Object.keys(errJson).sort(), ['code', 'message', 'status']);
      assert.equal(errJson.status, 'error');
      assert.equal(errJson.code, 'INVALID_DURATION');
    } else {
      assert.match(res.stderr, /INVALID_DURATION/);
    }
  }

  // 情况 B：日期单元格含敏感文本且格式非法
  const badDateBytes = await buildSyntheticXlsx([
    {
      name: 'Gameplay Online',
      rows: [
        ['Name', 'Date Of Play', 'Session Duration'],
        ['SECRET_TITLE_ALPHA', 'ORD_999888-bad-date', '01:00:00'],
      ],
    },
  ]);
  const badDatePath = join(dir, 'bad-date.xlsx');
  writeFileSync(badDatePath, badDateBytes);

  const dateRes = runVerifier(['--file', badDatePath, '--json']);
  assert.equal(dateRes.status, 1);
  assertStrictlyRedacted(dateRes, ['SECRET_TITLE_ALPHA', 'ORD_999888', badDatePath]);
  assert.equal(JSON.parse(dateRes.stdout).code, 'INVALID_DATE');

  // 情况 C：工作簿仅含交易表、缺少 Gameplay Online
  const noGameplayBytes = await buildSyntheticXlsx([
    {
      name: 'Transaction Detail',
      rows: [
        ['Order', 'Item'],
        ['ORD_999888', 'SECRET_TITLE_ALPHA'],
      ],
    },
  ]);
  const noGameplayPath = join(dir, 'only-tx.xlsx');
  writeFileSync(noGameplayPath, noGameplayBytes);

  const missingSheetRes = runVerifier(['--file', noGameplayPath, '--json']);
  assert.equal(missingSheetRes.status, 1);
  assertStrictlyRedacted(missingSheetRes, ['SECRET_TITLE_ALPHA', 'ORD_999888', noGameplayPath]);
  assert.equal(JSON.parse(missingSheetRes.stdout).code, 'MISSING_GAMEPLAY_ONLINE_SHEET');
});
