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
  if (typeof rangeHeader !== 'string' || totalSize <= 0) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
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

export default {
  async fetch(request, env) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', {
        status: 405,
        headers: withSecurityHeaders({}, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' })
      });
    }

    if (!env?.ASSETS || typeof env.ASSETS.fetch !== 'function') {
      return new Response('Assets binding unavailable', {
        status: 503,
        headers: withSecurityHeaders({}, { 'Content-Type': 'text/plain; charset=utf-8' })
      });
    }

    // 向 ASSETS 取完整静态文件（剥离 Range 以防未来底层行为变化产生双重切片）
    const cleanHeaders = new Headers(request.headers);
    cleanHeaders.delete('range');
    const upstreamReq = new Request(request.url, { method: 'GET', headers: cleanHeaders });
    const assetResp = await env.ASSETS.fetch(upstreamReq);

    if (!assetResp.ok) {
      return new Response(request.method === 'HEAD' ? null : assetResp.body, {
        status: assetResp.status,
        headers: withSecurityHeaders(assetResp.headers)
      });
    }

    const url = new URL(request.url);
    const isRangeMedia = /\.(?:mp4|m4a|ogg)$/i.test(url.pathname);
    const rangeHeader = request.headers.get('range');

    if (!isRangeMedia) {
      return new Response(request.method === 'HEAD' ? null : assetResp.body, {
        status: assetResp.status,
        headers: withSecurityHeaders(assetResp.headers)
      });
    }

    if (!rangeHeader) {
      const knownLen = assetResp.headers.get('content-length');
      if (knownLen && /^\d+$/.test(knownLen)) {
        return new Response(request.method === 'HEAD' ? null : assetResp.body, {
          status: 200,
          headers: withSecurityHeaders(assetResp.headers, {
            'Accept-Ranges': 'bytes',
            'Content-Length': knownLen
          })
        });
      }
      const fullBuffer = await assetResp.arrayBuffer();
      return new Response(request.method === 'HEAD' ? null : fullBuffer, {
        status: 200,
        headers: withSecurityHeaders(assetResp.headers, {
          'Accept-Ranges': 'bytes',
          'Content-Length': String(fullBuffer.byteLength)
        })
      });
    }

    const fullBuffer = await assetResp.arrayBuffer();
    const totalSize = fullBuffer.byteLength;

    const span = parseSingleByteRange(rangeHeader, totalSize);
    if (!span) {
      return new Response(null, {
        status: 416,
        headers: withSecurityHeaders(assetResp.headers, {
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes */${totalSize}`,
          'Content-Length': '0'
        })
      });
    }

    const [start, end] = span;
    const chunk = fullBuffer.slice(start, end + 1);
    return new Response(request.method === 'HEAD' ? null : chunk, {
      status: 206,
      headers: withSecurityHeaders(assetResp.headers, {
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${start}-${end}/${totalSize}`,
        'Content-Length': String(end - start + 1)
      })
    });
  }
};
