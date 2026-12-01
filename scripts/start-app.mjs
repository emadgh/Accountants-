import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
let port = process.env.APP_PORT || '3000';
let lan = process.env.ALLOW_LAN === '1';
let book;

try {
  const args = process.argv.slice(2);
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--help' || arg === '-h') {
      console.log(`Usage: accountants-start.bat [--port 3000] [--lan | --no-lan] [--book NAME]

  --port, -p   Port number from 1 to 65535 (default: 3000).
  --lan        Allow access from other devices on the local network.
  --no-lan     Allow access only on this computer (default).
  --book NAME  Use a separate data folder, login and attachments for this book.

Defaults can be edited at the top of accountants-start.bat.
Runs the development server, like npm run dev. Press Ctrl+C to stop.`);
      process.exit(0);
    }
    if (arg === '--port' || arg === '-p') {
      if (!args[index + 1]) throw new Error('A port number is required after ' + arg + '.');
      port = args[++index];
    } else if (arg.startsWith('--port=')) {
      port = arg.slice('--port='.length);
    } else if (arg === '--lan') {
      lan = true;
    } else if (arg === '--no-lan') {
      lan = false;
    } else if (arg === '--book') {
      book = args[++index] || '';
    } else if (arg.startsWith('--book=')) {
      book = arg.slice('--book='.length);
    } else {
      throw new Error('Unknown option: ' + arg + '. Use --help for usage.');
    }
  }

  if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('Port must be a whole number from 1 to 65535.');
  }
  if (book !== undefined) {
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(book)) throw new Error('Book name must use 1–40 lowercase letters, digits or hyphens and start with a letter or digit.');
    process.env.ACCOUNTING_BOOK = book;
    process.env.ACCOUNTING_DATA_DIR = join(root, 'data', 'books', 'book-' + book);
    process.env.NEXT_DIST_DIR = 'build/book-' + book;
    console.log('Accounting book: ' + book);
  }
  port = String(Number(port));
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (!(major === 24 || (major === 22 && minor >= 13))) {
    throw new Error('This application requires Node.js 22.13+ (22.x) or 24.x.');
  }
  const cli = join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
  if (!existsSync(cli)) throw new Error('Dependencies are missing. Run npm install in the project folder first.');

  const host = lan ? '0.0.0.0' : '127.0.0.1';
  console.log('Local: http://127.0.0.1:' + port);
  console.log('Local network access: ' + (lan ? 'ON' : 'OFF'));
  if (lan) {
    const addresses = new Set(Object.values(networkInterfaces()).flat().filter((item) => item && !item.internal && item.family === 'IPv4').map((item) => item.address));
    for (const address of addresses) console.log('Network: http://' + address + ':' + port);
  }
  console.log('Press Ctrl+C to stop.\n');
  process.chdir(root);
  process.argv = [process.execPath, cli, 'dev', '--webpack', '--hostname', host, '--port', port];
  // Run Next in this process so it owns terminal signals and server cleanup.
  createRequire(import.meta.url)(cli);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
