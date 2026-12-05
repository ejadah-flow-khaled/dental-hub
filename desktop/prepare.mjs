// Collects what the installer must carry: the Node runtime, the built server with its libraries, and the built web app.
// Run after "npm ci" and "npm run build" at the repository root. Used by the GitHub Actions recipe.
import { cpSync, mkdirSync, rmSync, copyFileSync, existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), out = join(root, 'desktop', 'bundle');
rmSync(out, { recursive: true, force: true }); mkdirSync(join(out, 'server'), { recursive: true }); mkdirSync(join(out, 'web'), { recursive: true });
copyFileSync(process.execPath, join(out, process.platform === 'win32' ? 'node.exe' : 'node'));
cpSync(join(root, 'server', 'dist'), join(out, 'server', 'dist'), { recursive: true });
cpSync(join(root, 'web', 'dist'), join(out, 'web', 'dist'), { recursive: true });
copyFileSync(join(root, 'server', 'package.json'), join(out, 'server', 'package.json'));
cpSync(join(root, 'server', 'sample-media'), join(out, 'server', 'sample-media'), { recursive: true });
if (existsSync(join(root, 'server', 'models'))) cpSync(join(root, 'server', 'models'), join(out, 'server', 'models'), { recursive: true });   // the AI model file, see SOURCES.md section 6   // the licensed sample pictures, see SOURCES.md
// Only the libraries the server needs at run time, including the PostgreSQL build for this operating system.
execSync('npm install --omit=dev --no-audit --no-fund', { cwd: join(out, 'server'), stdio: 'inherit' });
if (!existsSync(join(out, 'server', 'node_modules'))) throw new Error('server libraries were not installed');
console.log('desktop bundle ready in', out);
