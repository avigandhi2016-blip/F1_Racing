/**
 * Tiny zero-dependency static file server + browser launcher.
 * Run with: node server.js   (or just double-click Play_Game.bat)
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');

const ROOT = __dirname;
const START_PORT = 5173;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const server = http.createServer((req, res) => {
  let urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';

  const filePath = path.join(ROOT, path.normalize(urlPath).replace(/^(\.\.[/\\])+/, ''));
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403).end('Forbidden');
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found: ' + urlPath);
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
});

/**
 * Always serves on the same port, and never quietly moves to another one.
 *
 * Saved players live in the browser's storage, which is tied to the exact address
 * the game was opened from. Falling back to port 5174 would give the game a
 * different address, and every account saved on 5173 would look as though it had
 * vanished. So if the port is busy we check whether the game is already running
 * there and simply open that, rather than starting a second copy somewhere else.
 */
function listen(port) {
  server.once('error', (err) => {
    if (err.code !== 'EADDRINUSE') {
      console.error(err.message);
      process.exit(1);
    }
    const url = `http://127.0.0.1:${port}/`;
    http.get(url, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        if (body.includes('Apex Grand Prix')) {
          console.log('');
          console.log('   The game is already running. Opening it.');
          console.log('   Play here:  ' + url);
          console.log('');
          if (!process.argv.includes('--no-open')) {
            exec(`start "" "${url}"`, { shell: 'cmd.exe' });
          }
        } else {
          console.error(`\n   Something else is already using port ${port}.`);
          console.error('   Close it and run this again.\n');
        }
        process.exit(0);
      });
    }).on('error', () => {
      console.error(`\n   Port ${port} is in use by another program.`);
      console.error('   Close it and run this again.\n');
      process.exit(1);
    });
  });

  server.listen(port, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${port}/`;
    console.log('');
    console.log('  ==========================================');
    console.log('   APEX GRAND PRIX  -  game server running');
    console.log('  ==========================================');
    console.log('');
    console.log('   Play here:  ' + url);
    console.log('');
    console.log('   Keep this window open while you play.');
    console.log('   Close it (or press Ctrl+C) to stop.');
    console.log('');
    console.log('   Saved players are kept in your browser, on this computer.');
    console.log('');
    if (!process.argv.includes('--no-open')) {
      exec(`start "" "${url}"`, { shell: 'cmd.exe' });
    }
  });
}

listen(START_PORT);
