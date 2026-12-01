import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  fetchResource,
  validateDestinationUrl,
  isPrivateOrReservedIp,
  detectCharset,
  decodeBody,
} from '../src/fetch.js';

// "方曦" encoded as GBK (two bytes per character).
const GBK_FANGXI = Buffer.from([0xb7, 0xbd, 0xea, 0xd8]);

function startServer(handler) {
  const sockets = new Set();
  const server = http.createServer(handler);
  server.on('connection', socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        origin: `http://127.0.0.1:${server.address().port}`,
        // Stalled responses never end on their own: drop the sockets so the server can close.
        close: () => new Promise(r => {
          for (const socket of sockets) socket.destroy();
          server.close(r);
        }),
      });
    });
  });
}

test('private and reserved address ranges are recognized', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', 'not-an-ip', '']) {
    assert.equal(isPrivateOrReservedIp(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '1.1.1.1', '2606:4700:4700::1111']) {
    assert.equal(isPrivateOrReservedIp(ip), false, ip);
  }
});

test('destination validation blocks private targets, odd schemes, and IP literals in any notation', async () => {
  await assert.rejects(validateDestinationUrl('http://127.0.0.1/'), /non-public IP/);
  await assert.rejects(validateDestinationUrl('http://localhost:3000/'), /non-public host/);
  await assert.rejects(validateDestinationUrl('http://[::1]/'), /non-public IP/);
  await assert.rejects(validateDestinationUrl('http://169.254.169.254/latest/meta-data/'), /non-public IP/);
  // WHATWG URL parsing canonicalizes decimal and hex IPv4 forms before the check.
  await assert.rejects(validateDestinationUrl('http://2130706433/'), /non-public IP/);
  await assert.rejects(validateDestinationUrl('http://0x7f.0.0.1/'), /non-public IP/);
  await assert.rejects(validateDestinationUrl('file:///etc/passwd'), /non-HTTP/);
  await assert.rejects(validateDestinationUrl('not a url'), /Invalid URL/);
  assert.equal((await validateDestinationUrl('http://127.0.0.1:8080/x', { allowPrivate: true })).port, '8080');
});

test('the deadline covers both a server that never answers and a body that stalls', async () => {
  const srv = await startServer((req, res) => {
    if (req.url === '/stalled-body') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.write('<!doctype html><html><head><title>partial</title>');
      return; // never ends
    }
    // '/never': no response at all
  });
  try {
    for (const path of ['/never', '/stalled-body']) {
      const started = Date.now();
      const res = await fetchResource(`${srv.origin}${path}`, { allowPrivate: true, timeoutMs: 300 });
      assert.equal(res.ok, false, path);
      assert.equal(res.status, null, path);
      assert.match(res.error, /timed out after 300 ms/, path);
      assert.ok(Date.now() - started < 3000, path);
    }
  } finally {
    await srv.close();
  }
});

test('redirects are followed hop by hop, bounded, and re-validated', async () => {
  const srv = await startServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/hop') {
      const n = Number(url.searchParams.get('n') || 0);
      res.writeHead(302, { location: n > 0 ? `/hop?n=${n - 1}` : '/final' });
      return res.end();
    }
    if (url.pathname === '/loop') {
      res.writeHead(301, { location: '/loop' });
      return res.end();
    }
    if (url.pathname === '/no-location') {
      res.writeHead(302);
      return res.end();
    }
    if (url.pathname === '/to-file') {
      res.writeHead(302, { location: 'file:///etc/passwd' });
      return res.end();
    }
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('done');
  });
  try {
    const chain = await fetchResource(`${srv.origin}/hop?n=2`, { allowPrivate: true });
    assert.equal(chain.ok, true);
    assert.equal(chain.bodyText, 'done');
    assert.equal(chain.finalUrl, `${srv.origin}/final`);
    assert.deepEqual(chain.redirectChain.map(r => r.status), [302, 302, 302]);
    assert.equal(chain.redirectChain[0].from, `${srv.origin}/hop?n=2`);

    const loop = await fetchResource(`${srv.origin}/loop`, { allowPrivate: true, maxRedirects: 3 });
    assert.equal(loop.ok, false);
    assert.match(loop.error, /Exceeded maximum redirect hops \(3\)/);
    assert.equal(loop.redirectChain.length, 4);

    const noLocation = await fetchResource(`${srv.origin}/no-location`, { allowPrivate: true });
    assert.equal(noLocation.ok, false);
    assert.match(noLocation.error, /without Location header/);

    // The scheme check applies to every hop, even with --allow-private.
    const toFile = await fetchResource(`${srv.origin}/to-file`, { allowPrivate: true });
    assert.equal(toFile.ok, false);
    assert.match(toFile.error, /non-HTTP/);
  } finally {
    await srv.close();
  }
});

test('bodies are truncated at maxBytes and flagged', async () => {
  const srv = await startServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('x'.repeat(req.url === '/big' ? 5000 : 100));
  });
  try {
    const big = await fetchResource(`${srv.origin}/big`, { allowPrivate: true, maxBytes: 1024 });
    assert.equal(big.ok, true);
    assert.equal(big.truncated, true);
    assert.equal(big.bodyBuffer.length, 1024);

    const small = await fetchResource(`${srv.origin}/small`, { allowPrivate: true, maxBytes: 1024 });
    assert.equal(small.truncated, false);
    assert.equal(small.bodyBuffer.length, 100);
  } finally {
    await srv.close();
  }
});

test('charset is taken from a BOM, then Content-Type, then <meta>, defaulting to UTF-8', () => {
  assert.equal(detectCharset(Buffer.from('x'), 'text/html; charset=GB2312'), 'gb2312');
  assert.equal(detectCharset(Buffer.from('x'), 'text/html; charset="gbk"'), 'gbk');
  assert.equal(detectCharset(Buffer.from([0xef, 0xbb, 0xbf, 0x41]), 'text/html'), 'utf-8');
  assert.equal(detectCharset(Buffer.from('<html><head><meta charset="gb18030">'), 'text/html'), 'gb18030');
  assert.equal(detectCharset(Buffer.from('<meta http-equiv="Content-Type" content="text/html; charset=big5">'), ''), 'big5');
  assert.equal(detectCharset(Buffer.from('<html><head><title>plain</title>'), 'text/html'), 'utf-8');

  // A BOM outranks a stale Content-Type charset, as in browsers.
  const bomPage = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('<title>方曦</title>', 'utf8')]);
  assert.equal(detectCharset(bomPage, 'text/html; charset=windows-1252'), 'utf-8');
  assert.ok(decodeBody(bomPage, 'text/html; charset=windows-1252').text.includes('<title>方曦</title>'));
  assert.equal(detectCharset(Buffer.from([0xff, 0xfe, 0x41, 0x00]), 'text/html; charset=utf-8'), 'utf-16le');
  assert.equal(detectCharset(Buffer.from([0xfe, 0xff, 0x00, 0x41]), ''), 'utf-16be');

  // A commented-out declaration is not a declaration.
  const commented = Buffer.from('<!-- <meta charset="gbk"> --><meta charset="utf-8"><title>方曦</title>', 'utf8');
  assert.equal(detectCharset(commented, 'text/html'), 'utf-8');
  assert.ok(decodeBody(commented, 'text/html').text.includes('方曦'));
  assert.equal(detectCharset(Buffer.from('<!-- <meta charset="gbk"> --><title>no real declaration</title>'), ''), 'utf-8');
  assert.equal(detectCharset(Buffer.from('<!-- unterminated <meta charset="gbk">'), ''), 'utf-8');

  assert.deepEqual(decodeBody(GBK_FANGXI, 'text/html; charset=gbk'), { text: '方曦', charset: 'gbk' });
  assert.equal(decodeBody(Buffer.concat([Buffer.from('<meta charset="gb2312"><p>'), GBK_FANGXI]), 'text/html').text, '<meta charset="gb2312"><p>方曦');
  // An unknown label must not throw: it falls back to UTF-8.
  assert.deepEqual(decodeBody(Buffer.from('héllo', 'utf8'), 'text/html; charset=not-a-real-charset'), { text: 'héllo', charset: 'utf-8' });
});

test('a GBK page is decoded end to end, so titles and headings are readable', async () => {
  const page = Buffer.concat([
    Buffer.from('<!doctype html><html lang="zh-CN"><head><meta charset="gb2312"><title>'),
    GBK_FANGXI,
    Buffer.from('</title></head><body><h1>'),
    GBK_FANGXI,
    Buffer.from('</h1></body></html>'),
  ]);
  const srv = await startServer((req, res) => {
    res.writeHead(200, { 'content-type': req.url === '/header' ? 'text/html; charset=gb2312' : 'text/html' });
    res.end(page);
  });
  try {
    for (const path of ['/header', '/meta-only']) {
      const res = await fetchResource(`${srv.origin}${path}`, { allowPrivate: true });
      assert.equal(res.charset, 'gb2312', path);
      assert.ok(res.bodyText.includes('<title>方曦</title>'), path);
      assert.ok(res.bodyText.includes('<h1>方曦</h1>'), path);
    }
  } finally {
    await srv.close();
  }
});
