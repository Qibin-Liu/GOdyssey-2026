// Cloudflare Workers 边缘音视频 Range 切片与安全响应头处理器：
// - 静态 HTML/JS/CSS/WebP/WOFF2 由 Workers Static Assets 零开销直出（配合 _headers 施加同等级 CSP）
// - /media/*.mp4、/media/*.m4a、/media/*.ogg 经 runWorkerFirst 进入本 Worker，提供符合 RFC 9110 的
//   206 Partial Content 单段字节切片（兼容 iPhone/macOS Safari 视频与长音频拖动/循环），越界或多段请求返回 416。

export const STRICT_WEB_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "media-src 'self'",
  "connect-src 'none'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
  "base-uri 'none'"
].join('; ');

export const SECURITY_HEADERS = {
  'Content-Security-Policy': STRICT_WEB_CSP,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, noarchive, nosnippet',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Cache-Control': 'private, no-store'
};

export function parseSingleByteRange(rangeHeader, totalSize) {
  if (typeof rangeHeader !== 'string' || !Number.isSafeInteger(totalSize) || totalSize <= 0) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match || (!match[1] && !match[2])) return null;
  const [, left, right] = match;
  const leftNum = left ? Number(left) : NaN;
  const rightNum = right ? Number(right) : NaN;
  if ((left && !Number.isSafeInteger(leftNum)) || (right && !Number.isSafeInteger(rightNum))) {
    return null;
  }
  if (!left) {
    if (rightNum <= 0) return null;
    const start = Math.max(0, totalSize - rightNum);
    return [start, totalSize - 1];
  }
  const start = leftNum;
  const end = right ? Math.min(totalSize - 1, rightNum) : totalSize - 1;
  if (start < 0 || start >= totalSize || start > end) return null;
  return [start, end];
}

function withSecurityHeaders(initHeaders, extra = {}) {
  const headers = new Headers(initHeaders);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) headers.set(k, v);
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  return headers;
}

function matchesVersion(condition, headers) {
  if (condition === null) return true;
  if (condition.startsWith('"')) return condition === headers.get('etag');
  return condition === headers.get('last-modified') && Number.isFinite(Date.parse(condition));
}

// ASSETS 返回整段流。只保留和本次请求重叠的字节，读到结尾或浏览器取消时释放余下的流。
function readSpan(body, start, end) {
  const reader = body.getReader();
  let offset = 0;
  const stream = new ReadableStream({
    async pull(controller) {
      while (offset <= end) {
        const { done, value } = await reader.read();
        if (done) throw new Error('Media ended before requested range');
        const base = offset;
        offset += value.byteLength;
        if (offset <= start) continue;
        controller.enqueue(value.subarray(Math.max(0, start - base), end + 1 - base));
        if (offset > end) {
          controller.close();
          await reader.cancel();
        }
        return;
      }
    },
    cancel(reason) { return reader.cancel(reason); }
  }, { highWaterMark: 0 });
  // Workers 只为已知长度的流保留 Content-Length。Node 的离线测试使用标准流。
  return typeof FixedLengthStream === 'function'
    ? stream.pipeThrough(new FixedLengthStream(end - start + 1))
    : stream;
}

export default {
  async fetch(request, env) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', {
        status: 405,
        headers: withSecurityHeaders({}, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' })
      });
    }

    if (!env?.ASSETS || typeof env.ASSETS.fetch !== 'function') {
      return new Response(request.method === 'HEAD' ? null : 'Assets binding unavailable', {
        status: 503,
        headers: withSecurityHeaders({}, { 'Content-Type': 'text/plain; charset=utf-8' })
      });
    }

    // 向 ASSETS 取完整静态文件（剥离 Range 以防未来底层行为变化产生双重切片）
    const cleanHeaders = new Headers(request.headers);
    cleanHeaders.delete('range');
    cleanHeaders.delete('if-range');
    const upstreamReq = new Request(request.url, { method: 'GET', headers: cleanHeaders });
    const assetResp = await env.ASSETS.fetch(upstreamReq);

    const head = request.method === 'HEAD';
    const headers = withSecurityHeaders(assetResp.headers);
    const isMedia = /\.(?:mp4|m4a|ogg)$/i.test(new URL(request.url).pathname);
    if (assetResp.status !== 200 || !isMedia) {
      if (head) await assetResp.body?.cancel();
      return new Response(head ? null : assetResp.body, { status: assetResp.status, headers });
    }

    headers.set('Accept-Ranges', 'bytes');
    const range = request.headers.get('range');
    if (!range || !matchesVersion(request.headers.get('if-range'), headers)) {
      if (head) await assetResp.body?.cancel();
      return new Response(head ? null : assetResp.body, { headers });
    }

    // 仅在上游没有提供可用长度时才缓冲，以便计算尾段和 416 的完整大小。
    const length = headers.get('content-length');
    const known = /^\d+$/.test(length) && Number.isSafeInteger(Number(length));
    const buffer = known && assetResp.body ? null : await assetResp.arrayBuffer();
    const totalSize = buffer?.byteLength ?? Number(length);
    const span = parseSingleByteRange(range, totalSize);
    if (!buffer && (head || !span)) await assetResp.body.cancel();
    if (!span) {
      headers.set('Content-Range', `bytes */${totalSize}`);
      headers.set('Content-Length', '0');
      return new Response(null, { status: 416, headers });
    }

    const [start, end] = span;
    headers.set('Content-Range', `bytes ${start}-${end}/${totalSize}`);
    headers.set('Content-Length', String(end - start + 1));
    const body = head ? null : buffer ? new Uint8Array(buffer, start, end - start + 1)
      : readSpan(assetResp.body, start, end);
    return new Response(body, { status: 206, headers });
  }
};
