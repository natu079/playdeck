import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { InputError } from './errors.ts';
import {
  addGroup,
  addHost,
  deleteGroup,
  deleteHost,
  findHost,
  getInventory,
  updateGroup,
  updateHost,
} from './inventory.ts';
import { importInventory } from './inventoryImport.ts';
import { removeHostKeys, scanHostKeys, trustHostKeys } from './knownHosts.ts';
import { ROOT } from './paths.ts';
import { getModuleDefs, getModuleSummaries } from './moduleRegistry.ts';
import { parsePlaybookYaml } from './yamlPlaybook.ts';
import {
  createPlaybook,
  deletePlaybook,
  findPlaybooksUsingTarget,
  getPlaybook,
  getRevision,
  importPlaybookContent,
  importPlaybookFile,
  listImportablePlaybooks,
  listPlaybooks,
  listRevisions,
  renamePlaybookTarget,
  restoreRevision,
  updatePlaybook,
} from './playbooks.ts';
import {
  cancelRun,
  createRun,
  getAnsibleStatus,
  listHistory,
  readHistoryEntry,
  streamRun,
} from './runner.ts';
import {
  checkForUpdate,
  getUpdateStatus,
  startUpdate,
  streamUpdate,
} from './updater.ts';

const PORT = Number(process.env.PORT ?? 8788);
const HOST = process.env.HOST ?? '127.0.0.1';
const DIST_DIR = join(ROOT, 'dist');

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer);
    size += buffer.length;
    if (size > 2 * 1024 * 1024) throw new InputError('Request is too large');
    chunks.push(buffer);
  }
  if (chunks.length === 0) return {};
  const raw = Buffer.concat(chunks).toString('utf8');
  try {
    return JSON.parse(raw);
  } catch {
    throw new InputError('Invalid JSON');
  }
}

function decodeParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new InputError('Invalid URL');
  }
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

async function serveStatic(urlPath: string, res: ServerResponse): Promise<void> {
  let rel = '/';
  try {
    rel = decodeURIComponent(urlPath);
  } catch {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }
  if (rel === '/' || rel === '') rel = '/index.html';

  const target = normalize(join(DIST_DIR, rel));
  if (target !== DIST_DIR && !target.startsWith(DIST_DIR + sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  let filePath = target;
  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error('not a file');
  } catch {
    if (extname(rel)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    filePath = join(DIST_DIR, 'index.html');
    try {
      const info = await stat(filePath);
      if (!info.isFile()) throw new Error('not a file');
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(
        'dist is missing. During development open http://127.0.0.1:5180, or run npm run build then npm start.',
      );
      return;
    }
  }

  const data = await readFile(filePath);
  const ext = extname(filePath);
  res.writeHead(200, {
    'Content-Type': MIME[ext] ?? 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
  });
  res.end(data);
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const method = req.method ?? 'GET';
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const path = url.pathname;

  if (path.startsWith('/api/')) {
    if (method === 'GET' && path === '/api/status') {
      sendJson(res, 200, getAnsibleStatus());
      return;
    }

    // ---- updates
    if (method === 'GET' && path === '/api/update/check') {
      sendJson(res, 200, await checkForUpdate());
      return;
    }
    if (method === 'GET' && path === '/api/update/status') {
      sendJson(res, 200, getUpdateStatus());
      return;
    }
    if (method === 'POST' && path === '/api/update') {
      sendJson(res, 200, await startUpdate());
      return;
    }
    if (method === 'GET' && path === '/api/update/stream') {
      streamUpdate(req, res);
      return;
    }

    // ---- modules
    if (method === 'GET' && path === '/api/modules') {
      sendJson(res, 200, { modules: await getModuleSummaries() });
      return;
    }
    if (method === 'POST' && path === '/api/modules/batch') {
      const body = await readJsonBody(req);
      if (!body || typeof body !== 'object') throw new InputError('Invalid request');
      const rawNames = (body as Record<string, unknown>).names;
      if (!Array.isArray(rawNames)) throw new InputError('names must be an array');
      const names = rawNames.filter((item): item is string => typeof item === 'string');
      if (names.length > 200) throw new InputError('At most 200 modules can be fetched at once');
      sendJson(res, 200, { modules: await getModuleDefs(names) });
      return;
    }

    // ---- inventory
    if (method === 'GET' && path === '/api/inventory') {
      sendJson(res, 200, await getInventory());
      return;
    }

    if (method === 'POST' && path === '/api/inventory/import') {
      const body = await readJsonBody(req);
      if (!body || typeof body !== 'object') throw new InputError('Invalid request');
      const input = body as Record<string, unknown>;
      sendJson(res, 200, await importInventory(input.content, input.replace === true));
      return;
    }

    if (method === 'POST' && path === '/api/groups') {
      sendJson(res, 200, await addGroup(await readJsonBody(req)));
      return;
    }
    const groupMatch = path.match(/^\/api\/groups\/([^/]+)$/);
    if (method === 'PUT' && groupMatch) {
      sendJson(res, 200, await updateGroup(decodeParam(groupMatch[1]), await readJsonBody(req)));
      return;
    }
    if (method === 'DELETE' && groupMatch) {
      const groupName = decodeParam(groupMatch[1]);
      const using = await findPlaybooksUsingTarget(groupName);
      if (using.length > 0) {
        throw new InputError(
          `Cannot delete group "${groupName}" because it is used by Playbook ${using.join(', ')}`,
        );
      }
      sendJson(res, 200, await deleteGroup(groupName));
      return;
    }

    if (method === 'POST' && path === '/api/hosts') {
      sendJson(res, 200, await addHost(await readJsonBody(req)));
      return;
    }
    const knownHostMatch = path.match(/^\/api\/hosts\/([^/]+)\/known-host$/);
    if (knownHostMatch) {
      const hostName = decodeParam(knownHostMatch[1]);
      const inventory = await getInventory();
      const host = findHost(inventory, hostName);
      if (!host) throw new InputError('Host not found');
      if (method === 'GET') {
        sendJson(res, 200, await scanHostKeys(host));
        return;
      }
      if (method === 'POST' || method === 'DELETE') {
        const body = await readJsonBody(req);
        const rawKeys =
          body && typeof body === 'object' ? (body as Record<string, unknown>).keys : undefined;
        if (
          rawKeys !== undefined &&
          (!Array.isArray(rawKeys) || rawKeys.some((key) => typeof key !== 'string'))
        ) {
          throw new InputError('keys must be an array of strings');
        }
        const keyIds =
          rawKeys === undefined ? undefined : (rawKeys as string[]).map((key) => key.trim()).filter(Boolean);
        if (method === 'POST') {
          sendJson(res, 200, await trustHostKeys(host, keyIds));
        } else {
          sendJson(res, 200, await removeHostKeys(host, keyIds ?? []));
        }
        return;
      }
    }

    const hostMatch = path.match(/^\/api\/hosts\/([^/]+)$/);
    if (method === 'PUT' && hostMatch) {
      const originalName = decodeParam(hostMatch[1]);
      const body = (await readJsonBody(req)) as Record<string, unknown>;
      const updated = await updateHost(originalName, body);
      const newName = typeof body.name === 'string' ? body.name.trim() : originalName;
      if (
        newName !== originalName &&
        !updated.groups.some((group) => group.name === originalName)
      ) {
        await renamePlaybookTarget(originalName, newName);
      }
      sendJson(res, 200, updated);
      return;
    }
    if (method === 'DELETE' && hostMatch) {
      const hostName = decodeParam(hostMatch[1]);
      const using = await findPlaybooksUsingTarget(hostName);
      if (using.length > 0) {
        throw new InputError(
          `Cannot delete host "${hostName}" because it is targeted by Playbook ${using.join(', ')}`,
        );
      }
      sendJson(res, 200, await deleteHost(hostName));
      return;
    }

    // ---- playbooks
    if (method === 'GET' && path === '/api/playbooks') {
      sendJson(res, 200, { playbooks: await listPlaybooks() });
      return;
    }
    if (method === 'POST' && path === '/api/playbooks') {
      sendJson(res, 200, await createPlaybook(await readJsonBody(req)));
      return;
    }
    if (method === 'GET' && path === '/api/playbooks/importable') {
      sendJson(res, 200, { files: await listImportablePlaybooks() });
      return;
    }
    if (method === 'POST' && path === '/api/playbooks/parse-yaml') {
      sendJson(res, 200, await parsePlaybookYaml(await readJsonBody(req)));
      return;
    }
    if (method === 'POST' && path === '/api/playbooks/import') {
      const body = await readJsonBody(req);
      if (!body || typeof body !== 'object') throw new InputError('Invalid request');
      const input = body as Record<string, unknown>;
      const playbook =
        typeof input.file === 'string'
          ? await importPlaybookFile(input.file)
          : await importPlaybookContent(input);
      sendJson(res, 200, playbook);
      return;
    }

    const revisionsMatch = path.match(/^\/api\/playbooks\/([^/]+)\/revisions$/);
    if (method === 'GET' && revisionsMatch) {
      sendJson(res, 200, { revisions: await listRevisions(decodeParam(revisionsMatch[1])) });
      return;
    }
    const restoreMatch = path.match(/^\/api\/playbooks\/([^/]+)\/revisions\/([^/]+)\/restore$/);
    if (method === 'POST' && restoreMatch) {
      sendJson(
        res,
        200,
        await restoreRevision(decodeParam(restoreMatch[1]), decodeParam(restoreMatch[2])),
      );
      return;
    }
    const revisionMatch = path.match(/^\/api\/playbooks\/([^/]+)\/revisions\/([^/]+)$/);
    if (method === 'GET' && revisionMatch) {
      sendJson(
        res,
        200,
        await getRevision(decodeParam(revisionMatch[1]), decodeParam(revisionMatch[2])),
      );
      return;
    }

    const playbookMatch = path.match(/^\/api\/playbooks\/([^/]+)$/);
    if (playbookMatch) {
      const id = decodeParam(playbookMatch[1]);
      if (method === 'GET') {
        sendJson(res, 200, await getPlaybook(id));
        return;
      }
      if (method === 'PUT') {
        sendJson(res, 200, await updatePlaybook(id, await readJsonBody(req)));
        return;
      }
      if (method === 'DELETE') {
        await deletePlaybook(id);
        sendJson(res, 200, { ok: true });
        return;
      }
    }

    // ---- runs
    if (method === 'POST' && path === '/api/runs') {
      sendJson(res, 200, await createRun(await readJsonBody(req)));
      return;
    }
    const streamMatch = path.match(/^\/api\/runs\/([^/]+)\/stream$/);
    if (method === 'GET' && streamMatch) {
      const ok = streamRun(decodeParam(streamMatch[1]), req, res);
      if (!ok) sendJson(res, 404, { error: 'Run not found' });
      return;
    }
    const cancelMatch = path.match(/^\/api\/runs\/([^/]+)\/cancel$/);
    if (method === 'POST' && cancelMatch) {
      const ok = cancelRun(decodeParam(cancelMatch[1]));
      if (ok) sendJson(res, 200, { ok: true });
      else sendJson(res, 409, { error: 'Run is not active' });
      return;
    }

    // ---- history
    if (method === 'GET' && path === '/api/history') {
      sendJson(res, 200, { entries: await listHistory() });
      return;
    }
    const historyMatch = path.match(/^\/api\/history\/([^/]+)$/);
    if (method === 'GET' && historyMatch) {
      const entry = await readHistoryEntry(decodeParam(historyMatch[1]));
      if (!entry) {
        sendJson(res, 404, { error: 'History entry not found' });
        return;
      }
      sendJson(res, 200, entry);
      return;
    }

    sendJson(res, 404, { error: 'API not found' });
    return;
  }

  if (method !== 'GET' && method !== 'HEAD') {
    sendJson(res, 405, { error: 'Method Not Allowed' });
    return;
  }
  await serveStatic(path, res);
}

const server = createServer((req, res) => {
  handle(req, res).catch((error: unknown) => {
    if (res.headersSent) {
      try {
        res.end();
      } catch {
        // すでに切断済み
      }
      return;
    }
    if (error instanceof InputError) {
      sendJson(res, 400, { error: error.message });
      return;
    }
    console.error('[server]', error);
    sendJson(res, 500, { error: 'Internal server error' });
  });
});

server.listen(PORT, HOST, () => {
  if (process.env.NODE_ENV === 'production') {
    console.log(`\n  Playdeck  http://${HOST}:${PORT}`);
  } else {
    console.log(`\n  Playdeck API  http://${HOST}:${PORT}`);
  }
});
