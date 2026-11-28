// Throwaway static server for a production build (localhost only) + the developer's ROM at /__rom (streamed, never copied).
// usage: node serve-dist.cjs <distDir> <port> <romPath>
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const [dir, port, rom] = process.argv.slice(2);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.map': 'application/json', '.json': 'application/json' };
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/__rom') { res.setHeader('Content-Type', 'application/octet-stream'); fs.createReadStream(rom).pipe(res); return; }
  let p = path.join(dir, decodeURIComponent(u.pathname));
  if (!p.startsWith(path.resolve(dir))) { res.statusCode = 403; res.end(); return; }
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!fs.existsSync(p)) { res.statusCode = 404; res.end('nf'); return; }
  res.setHeader('Content-Type', types[path.extname(p)] || 'application/octet-stream');
  fs.createReadStream(p).pipe(res);
}).listen(Number(port), 'localhost', () => console.log('listening ' + port));
