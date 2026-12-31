// 纯本机离线脱敏 PSN 官方个人数据导出 .xlsx 结构体检工具。
// 用法：node ./tools/verify-psn-xlsx-local.mjs --file <path> [--structure-only] [--json]
// 安全铁律：零网络依赖、只读打开不写改原文件、绝不在 stdout/stderr/JSON 中回显任何游戏标题、订单号、工作表名、单元格原文或本机文件路径。

import { closeSync, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectGameplayOnlineXlsx, parseGameplayOnlineXlsx, XlsxError } from '../app/src/manual/xlsx-gameplay.ts';
import { describeGameplayStructure } from '../app/src/manual/psn-structure.ts';

const MAX_FILE_BYTES = 64 * 1024 * 1024;
const REPORT_TIME_ZONE = 'Asia/Shanghai';

const FINANCIAL_OR_STARS_SHEET_RE =
  /\b(?:transaction|transactions|purchase|purchases|order|orders|payment|payments|wallet|billing|stars)\b|transactiondetail|starspoints/i;

const STATIC_ERROR_MESSAGES = Object.freeze({
  MISSING_FILE_ARG: '请通过 --file <path> 指定本机 .xlsx 文件。',
  UNKNOWN_ARG: '命令行参数无效，仅支持 --file <path> 与可选的 --structure-only、--json。',
  FILE_NOT_FOUND: '未找到指定的本机 .xlsx 文件。',
  NOT_REGULAR_FILE: '目标路径不是普通文件（已拒绝目录或符号链接）。',
  FILE_EMPTY: '目标文件为空（0 字节）。',
  FILE_TOO_LARGE: '目标文件体积超出本机离线体检安全上限（64 MiB）。',
  FILE_READ_FAILED: '无法只读读取目标文件，请检查文件权限或占用状态。',
  INVALID_ZIP_PATH: '压缩包包含越界或非法内部路径。',
  INVALID_ZIP: '文件不是有效的 .xlsx（ZIP）工作簿或压缩结构已损坏。',
  UNSUPPORTED_ZIP64: '不支持超大 ZIP64 工作簿。',
  ZIP_MAX_ENTRIES_EXCEEDED: '工作簿内部条目数量超出安全上限（256）。',
  ENCRYPTED_ZIP: '不支持受密码加密保护的 Excel 工作簿。',
  ZIP_MAX_SIZE_EXCEEDED: '工作簿解压体积超出 32 MiB 安全上限。',
  MISSING_ZIP_ENTRY: '工作簿缺少必需的 OOXML 组件条目。',
  UNSUPPORTED_COMPRESSION: '工作簿使用了不支持的压缩算法。',
  ZIP_CRC_MISMATCH: '工作簿内部数据块 CRC32 校验未通过。',
  INVALID_CELL_REF: '工作表包含无效的单元格行列引用。',
  INVALID_DATE: 'Gameplay Online 包含无法识别或超出有效范围的日期字段。',
  INVALID_SHARED_STRING: '工作簿共享字符串表（sharedStrings）索引越界。',
  INVALID_DURATION: 'Gameplay Online 包含无法识别或超出安全范围的会话时长字段。',
  MISSING_GAMEPLAY_ONLINE_SHEET: '未在工作簿中找到 Gameplay Online 工作表。',
  MISSING_WORKSHEET_REL: 'Gameplay Online 工作表关系映射缺失。',
  AMBIGUOUS_WORKSHEET: 'Gameplay Online 工作表映射有冲突，请核对官方原表。',
  DUPLICATE_GAMEPLAY_SHEET: '发现多张 Gameplay Online 表，请只保留要核对的一张。',
  DUPLICATE_COLUMN: '游玩表有重复表头，请先核对列的含义。',
  DUPLICATE_DURATION: '同一行有多个时长读数，请先核对单位。',
  DUPLICATE_ROW: '游玩表行号重复，请核对原表。',
  DUPLICATE_CELL: '游玩表有重复单元格，请核对原表。',
  DURATION_UNIT_REQUIRED: '部分时长的单位不明确。请在桌面版核对单位，或只保留日期。',
  EMPTY_GAMEPLAY: '没有可核对的游玩记录。',
  GAMEPLAY_MAX_ROWS_EXCEEDED: '游玩记录超过本机核对上限。',
  FORBIDDEN_SECTION: '游玩表混有交易或 Stars 栏目，请只使用独立的游玩表。',
  INVALID_GAMEPLAY_CELL: '游玩字段包含公式、错误或不支持的单元格类型，请核对原表。',
  MISSING_HEADER_ROW: 'Gameplay Online 前 10 行未找到有效表头。',
  MISSING_REQUIRED_COLUMNS: 'Gameplay Online 缺少必需列（Name、Date Of Play、Session Duration）。',
  INCOMPLETE_ROW: 'Gameplay Online 存在缺少必填字段的不完整数据行。',
  INVALID_TOTAL_SESSION: 'Gameplay Online 存在非整数的会话次数字段。',
  DURATION_OVERFLOW: '单条或累计游玩时长超出安全统计上限。',
  UNKNOWN_XLSX_ERROR: '工作簿结构校验未通过。',
});

class LocalVerifyError extends Error {
  constructor(code) {
    super(code);
    this.name = 'LocalVerifyError';
    this.code = code;
  }
}

const REPORT_MONTH_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: REPORT_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
});

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function hasControlChar(text) {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function extractYearMonth(rawPlayedAt) {
  if (typeof rawPlayedAt !== 'string') throw new XlsxError('INVALID_DATE');
  const trimmed = rawPlayedAt.trim();
  if (!trimmed || hasControlChar(trimmed)) throw new XlsxError('INVALID_DATE');

  // 1. 带时区偏移或 Z 的 RFC3339 时间戳（按报告时区归一化到 YYYY-MM，不保留具体日期与时刻）
  const rfcMatch =
    /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:([Zz])|([+-])(\d{2}):(\d{2}))$/.exec(
      trimmed,
    );
  if (rfcMatch) {
    const year = Number.parseInt(rfcMatch[1], 10);
    const month = Number.parseInt(rfcMatch[2], 10);
    const day = Number.parseInt(rfcMatch[3], 10);
    const hh = Number.parseInt(rfcMatch[4], 10);
    const mm = Number.parseInt(rfcMatch[5], 10);
    const ss = Number.parseInt(rfcMatch[6], 10);
    if (
      month < 1 ||
      month > 12 ||
      day < 1 ||
      day > daysInMonth(year, month) ||
      hh > 23 ||
      mm > 59 ||
      ss > 59
    ) {
      throw new XlsxError('INVALID_DATE');
    }
    if (!rfcMatch[7]) {
      const offH = Number.parseInt(rfcMatch[9], 10);
      const offM = Number.parseInt(rfcMatch[10], 10);
      if (offH > 23 || offM > 59) throw new XlsxError('INVALID_DATE');
    }
    const iso = trimmed.replace(' ', 'T');
    const epochMs = Date.parse(iso);
    if (!Number.isFinite(epochMs)) throw new XlsxError('INVALID_DATE');
    const parts = REPORT_MONTH_FORMATTER.formatToParts(new Date(epochMs));
    const yPart = parts.find(p => p.type === 'year')?.value ?? '';
    const mPart = parts.find(p => p.type === 'month')?.value ?? '';
    const reportYear = Number.parseInt(yPart, 10);
    if (!Number.isFinite(reportYear) || reportYear < 1994 || reportYear > 9999 || mPart.length !== 2) {
      throw new XlsxError('INVALID_DATE');
    }
    return `${yPart}-${mPart}`;
  }

  // 2. 无时区本地日期或日期时间（YYYY-MM-DD / YYYY/MM/DD，可选时间）
  const localMatch =
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?)?$/.exec(
      trimmed,
    );
  if (localMatch) {
    const year = Number.parseInt(localMatch[1], 10);
    const month = Number.parseInt(localMatch[2], 10);
    const day = Number.parseInt(localMatch[3], 10);
    if (year < 1994 || year > 9999 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
      throw new XlsxError('INVALID_DATE');
    }
    if (localMatch[4] !== undefined) {
      const hh = Number.parseInt(localMatch[4], 10);
      const mm = Number.parseInt(localMatch[5], 10);
      const ss = localMatch[6] !== undefined ? Number.parseInt(localMatch[6], 10) : 0;
      if (hh > 23 || mm > 59 || ss > 59) throw new XlsxError('INVALID_DATE');
    }
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
  }

  throw new XlsxError('INVALID_DATE');
}

function isFinancialOrStarsSheet(sheetName) {
  if (typeof sheetName !== 'string') return false;
  const normalized = sheetName.trim().replace(/[_-]+/g, ' ');
  return FINANCIAL_OR_STARS_SHEET_RE.test(normalized);
}

function readLocalFileReadOnly(filePath) {
  const resolved = resolve(filePath);
  let linkStat;
  try {
    linkStat = lstatSync(resolved, { throwIfNoEntry: false });
  } catch {
    throw new LocalVerifyError('FILE_READ_FAILED');
  }
  if (!linkStat) throw new LocalVerifyError('FILE_NOT_FOUND');
  if (linkStat.isSymbolicLink() || !linkStat.isFile()) {
    throw new LocalVerifyError('NOT_REGULAR_FILE');
  }

  let fd;
  try {
    fd = openSync(resolved, 'r');
  } catch (err) {
    if (err && typeof err === 'object' && err.code === 'ENOENT') {
      throw new LocalVerifyError('FILE_NOT_FOUND');
    }
    throw new LocalVerifyError('FILE_READ_FAILED');
  }

  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new LocalVerifyError('NOT_REGULAR_FILE');
    if (stat.size <= 0) throw new LocalVerifyError('FILE_EMPTY');
    if (stat.size > MAX_FILE_BYTES) throw new LocalVerifyError('FILE_TOO_LARGE');

    const buffer = Buffer.allocUnsafe(stat.size);
    let offset = 0;
    while (offset < stat.size) {
      const bytesRead = readSync(fd, buffer, offset, stat.size - offset, offset);
      if (bytesRead <= 0) break;
      offset += bytesRead;
    }
    return new Uint8Array(buffer.buffer, buffer.byteOffset, offset);
  } finally {
    try {
      closeSync(fd);
    } catch {
      // 只读句柄关闭忽略次生异常
    }
  }
}

export function sanitizeVerifyError(err) {
  let rawCode = 'UNKNOWN_XLSX_ERROR';
  if (err instanceof XlsxError || err instanceof LocalVerifyError) {
    rawCode = err.code;
  } else if (err && typeof err === 'object' && err.name === 'XlsxError' && typeof err.code === 'string') {
    rawCode = err.code;
  }
  // 错误码也必须来自固定表，不能因大写字符串看起来像状态码就输出原值。
  const code = typeof rawCode === 'string' && Object.hasOwn(STATIC_ERROR_MESSAGES, rawCode)
    ? rawCode : 'UNKNOWN_XLSX_ERROR';
  const message = STATIC_ERROR_MESSAGES[code];
  return {
    status: 'error',
    code,
    message,
  };
}

export async function verifyPsnXlsxBuffer(inputBytes) {
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
  if (bytes.byteLength <= 0) throw new LocalVerifyError('FILE_EMPTY');
  if (bytes.byteLength > MAX_FILE_BYTES) throw new LocalVerifyError('FILE_TOO_LARGE');

  const parsed = await parseGameplayOnlineXlsx(bytes);
  const uniqueTitles = new Set();
  const coveredMonths = new Set();
  let totalSeconds = 0;

  for (const row of parsed.rows) {
    const normalizedTitle = row.title.trim().replace(/\s+/gu, ' ').toLowerCase();
    if (!normalizedTitle || hasControlChar(normalizedTitle)) {
      throw new XlsxError('INCOMPLETE_ROW');
    }
    uniqueTitles.add(normalizedTitle);

    const month = extractYearMonth(row.playedAt);
    coveredMonths.add(month);

    if (!Number.isSafeInteger(row.durationSeconds) || row.durationSeconds < 0) {
      throw new XlsxError('INVALID_DURATION');
    }
    const nextTotal = totalSeconds + row.durationSeconds;
    if (!Number.isSafeInteger(nextTotal)) {
      throw new LocalVerifyError('DURATION_OVERFLOW');
    }
    totalSeconds = nextTotal;
  }

  const uniqueTitleCount = uniqueTitles.size;
  uniqueTitles.clear();

  const sortedMonths = [...coveredMonths].sort();
  coveredMonths.clear();

  const earliestMonth = sortedMonths.length > 0 ? sortedMonths[0] : null;
  const latestMonth = sortedMonths.length > 0 ? sortedMonths[sortedMonths.length - 1] : null;
  const monthCount = sortedMonths.length;
  const totalHours = Math.round((totalSeconds / 3600) * 100) / 100;
  const ignoredSheetCount = parsed.ignoredSheets.length;
  const ignoredFinancialOrStars = parsed.ignoredSheets.some(isFinancialOrStarsSheet);

  return {
    status: 'ok',
    fileBytes: bytes.byteLength,
    sessionRowCount: parsed.rows.length,
    uniqueTitleCount,
    earliestMonth,
    latestMonth,
    monthCount,
    totalSeconds,
    totalHours,
    ignoredSheetCount,
    ignoredFinancialOrStars,
  };
}

export async function verifyPsnXlsxFile(filePath) {
  const bytes = readLocalFileReadOnly(filePath);
  return verifyPsnXlsxBuffer(bytes);
}

function parseCliArgs(argv) {
  let filePath = '';
  const asJson = argv.includes('--json');
  const structureOnly = argv.includes('--structure-only');
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json' || arg === '--structure-only') {
      continue;
    } else if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--file') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) {
        return { asJson, help: false, error: new LocalVerifyError('MISSING_FILE_ARG') };
      }
      filePath = next;
      i++;
    } else if (arg.startsWith('--file=')) {
      const val = arg.slice('--file='.length).trim();
      if (!val) {
        return { asJson, help: false, error: new LocalVerifyError('MISSING_FILE_ARG') };
      }
      filePath = val;
    } else {
      const wantsJson = asJson || argv.includes('--json');
      return { asJson: wantsJson, help: false, error: new LocalVerifyError('UNKNOWN_ARG') };
    }
  }

  if (help) return { asJson, help: true, filePath: '' };
  if (!filePath) return { asJson, help: false, error: new LocalVerifyError('MISSING_FILE_ARG') };
  return { asJson, help: false, filePath, structureOnly };
}

function formatHumanReport(report) {
  const spanText =
    report.earliestMonth && report.latestMonth
      ? `${report.earliestMonth} .. ${report.latestMonth} (${report.monthCount} months)`
      : 'none (0 months)';
  return [
    'PSN Gameplay Online 本地脱敏结构体检',
    'status: ok',
    `fileBytes: ${report.fileBytes}`,
    `sessionRowCount: ${report.sessionRowCount}`,
    `uniqueTitleCount: ${report.uniqueTitleCount}`,
    `monthSpan: ${spanText}`,
    `totalSeconds: ${report.totalSeconds}`,
    `totalHours: ${report.totalHours}`,
    `ignoredSheetCount: ${report.ignoredSheetCount}`,
    `ignoredFinancialOrStars: ${report.ignoredFinancialOrStars}`,
  ].join('\n');
}

async function runCli(argv) {
  const parsedArgs = parseCliArgs(argv);
  if (parsedArgs.help) {
    process.stdout.write(
      '用法: node ./tools/verify-psn-xlsx-local.mjs --file <path> [--structure-only] [--json]\n' +
        '--structure-only 仅核对作品代号、区间时区和分版口径，不显示行数、日期或时长。\n' +
        '说明: 纯本机只读校验 PSN 导出 .xlsx 的 Gameplay Online 表结构，输出严格脱敏统计。\n',
    );
    return 0;
  }
  if (parsedArgs.error) {
    const safeErr = sanitizeVerifyError(parsedArgs.error);
    if (parsedArgs.asJson) {
      process.stdout.write(JSON.stringify(safeErr, null, 2) + '\n');
    } else {
      process.stderr.write(`[ERROR] ${safeErr.code}: ${safeErr.message}\n`);
    }
    return 1;
  }

  try {
    const report = parsedArgs.structureOnly
      ? { status: 'ok', structure: await inspectGameplayOnlineXlsx(readLocalFileReadOnly(parsedArgs.filePath)) }
      : await verifyPsnXlsxFile(parsedArgs.filePath);
    if (parsedArgs.asJson) {
      process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    } else {
      const output = parsedArgs.structureOnly ? describeGameplayStructure(report.structure).join('\n') : formatHumanReport(report);
      process.stdout.write(output + '\n');
    }
    return 0;
  } catch (err) {
    const safeErr = sanitizeVerifyError(err);
    if (parsedArgs.asJson) {
      process.stdout.write(JSON.stringify(safeErr, null, 2) + '\n');
    } else {
      process.stderr.write(`[ERROR] ${safeErr.code}: ${safeErr.message}\n`);
    }
    return 1;
  }
}

const isMain =
  Boolean(process.argv[1]) && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const code = await runCli(process.argv.slice(2));
  process.exitCode = code;
}
