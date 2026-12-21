const { app, BrowserWindow, dialog, ipcMain, safeStorage, shell, session } = require('electron');
const fs = require('node:fs/promises');
const { createReadStream, constants } = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawn, execFile, execFileSync } = require('node:child_process');
const { createInterface } = require('node:readline');
const { createHash } = require('node:crypto');
const page = path.join(__dirname, 'dist', 'flycam.html');
const runtime = app.isPackaged ? path.join(process.resourcesPath, 'runtime') : path.resolve(__dirname, '..');
const python = app.isPackaged ? path.join(runtime, 'python.exe') : 'python';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
let win, project, stage, last, child, sources;
const linksFile = (key) => path.join(app.getPath('userData'), 'sources', key + '.json');
async function remember(key, paths) {
  const file = linksFile(key);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(paths), { mode: 0o600 });
}
async function restore(p, key) {
  const valid = async (name, sha) => {
    try {
      if (!path.isAbsolute(name)) return false;
      await regular(name);
      return (await sum(name)) === sha;
    } catch {
      return false;
    }
  };
  let old;
  try {
    old = JSON.parse(await fs.readFile(linksFile(key), 'utf8'));
  } catch {
    old = [];
  }
  const found = new Map();
  for (const [i, row] of p.photos.entries()) {
    if (!found.has(row.sha256) && (await valid(old?.[i], row.sha256))) found.set(row.sha256, old[i]);
  }
  const missing = new Set(p.photos.map((v) => v.sha256).filter((hash) => !found.has(hash)));
  if (missing.size) {
    const pick = await dialog.showOpenDialog(win, {
      title: 'Thiếu ' + missing.size + ' ảnh gốc. Chọn thư mục chứa ảnh để liên kết lại',
      properties: ['openDirectory', 'multiSelections'],
    });
    required(!pick.canceled, 'Chưa liên kết ảnh gốc. Mở lại dự án và chọn thư mục chứa ảnh.');
    for (const dir of pick.filePaths) {
      for await (const item of await fs.opendir(dir)) {
        if (!missing.size) break;
        if (!item.isFile() || !/\.jpe?g$/i.test(item.name)) continue;
        const full = path.join(dir, item.name);
        await regular(full);
        const hash = await sum(full);
        if (missing.delete(hash)) found.set(hash, full);
      }
    }
    required(
      !missing.size,
      'Còn ' + missing.size + ' ảnh bị thay đổi hoặc không tìm thấy. Chọn lại thư mục chứa đúng ảnh gốc.',
    );
  }
  const paths = p.photos.map((v) => found.get(v.sha256));
  const metadata = [];
  for (const name of paths)
    metadata.push({ url: pathToFileURL(name).href, size: (await fs.stat(name)).size });
  await remember(key, paths);
  return { paths, metadata };
}
const prefs = () => path.join(app.getPath('userData'), 'destination.json');
const required = (condition, msg = 'Thao tác không hợp lệ.') => {
  if (!condition) throw Error(msg);
};
const regular = async (file) => {
  const st = await fs.lstat(file);
  required(st.isFile() && !st.isSymbolicLink(), 'Tệp không hợp lệ.');
};
const sum = async (file) => {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(file)) h.update(chunk);
  return h.digest('hex');
};
// SPEC 116 FR-1169: 128 px JPEG thumbnails live in <project>.ovfly/thumbs/<index>.jpg, because a
// worker cannot read a linked original. Without one the Photos pane shows the original.
const thumbMax = 256 * 1024;
const thumbAt = async (dir, i) => {
  const file = path.join(dir, 'thumbs', i + '.jpg');
  const st = await fs.lstat(file).catch(() => undefined);
  if (st?.isFile() && st.size <= thumbMax) return fs.readFile(file);
};
function action(name, handler) {
  ipcMain.handle(name, (event, ...args) => {
    required(
      event.senderFrame === win.webContents.mainFrame && event.senderFrame.url === pathToFileURL(page).href,
    );
    if (child && name !== 'cancel') throw Error('Đang có tác vụ chạy.');
    return handler(...args);
  });
}
action('begin', async (id) => {
  required(uuid.test(id));
  const chosen = await dialog.showOpenDialog(win, {
    title: 'Chọn nơi lưu dự án Flycam',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (chosen.canceled) return false;
  const dir = path.join(chosen.filePaths[0], id + '.ovfly');
  await fs.mkdir(dir);
  stage = { id, dir, paths: [], thumbs: [] };
  return true;
});
action('image', async (i, file, prior, thumb) => {
  required(stage && stage.paths.length === i);
  const name = Number.isInteger(prior) ? sources?.[prior] : file;
  required(typeof name === 'string' && path.isAbsolute(name), 'Không tìm thấy liên kết ảnh gốc.');
  await regular(name);
  stage.paths.push(name);
  // A thumbnail is optional: anything else is dropped rather than failing the save.
  stage.thumbs.push(thumb instanceof Uint8Array && thumb.length <= thumbMax ? thumb : undefined);
});
action('finish', async (json) => {
  const p = JSON.parse(json);
  required(stage && p.version === 2 && p.id === stage.id && p.photos.length === stage.paths.length);
  for (const [i, name] of stage.paths.entries()) {
    required((await sum(name)) === p.photos[i].sha256, 'Ảnh số ' + (i + 1) + ' đã thay đổi. Hãy nạp lại.');
  }
  await remember(createHash('sha256').update(json).digest('hex'), stage.paths);
  for (const [i, thumb] of stage.thumbs.entries()) {
    if (!thumb) continue;
    await fs.mkdir(path.join(stage.dir, 'thumbs'), { recursive: true });
    await fs.writeFile(path.join(stage.dir, 'thumbs', i + '.jpg'), thumb, { flag: 'wx' });
  }
  await fs.writeFile(path.join(stage.dir, 'project.json'), json, { flag: 'wx' });
  project = stage.dir;
  sources = stage.paths;
  stage = last = undefined;
  return project;
});
action('activate', async (file, expected) => {
  required(path.isAbsolute(file) && path.basename(file) === 'project.json');
  await regular(file);
  const data = await fs.readFile(file);
  const key = createHash('sha256').update(data).digest('hex');
  required(key === expected, 'Dự án đã thay đổi. Vui lòng mở lại.');
  const p = JSON.parse(data.toString('utf8'));
  const links = p.version === 2 ? await restore(p, key) : undefined;
  if (links) for (const [i, row] of links.metadata.entries()) row.thumb = await thumbAt(path.dirname(file), i);
  project = path.dirname(file);
  sources = links?.paths;
  last = undefined;
  return links?.metadata;
});
function workerEnv() {
  const env = {
    ...process.env,
    OPENBLAS_NUM_THREADS: '1',
    // flight.py sets OMP_NUM_THREADS to its own thread count (cores and free RAM) before native libraries loads.
    PYTHONDONTWRITEBYTECODE: '1',
    PYTHONUTF8: '1',
  };
  if (app.isPackaged) {
    for (const key of [
      'PYTHONHOME',
      'PYTHONPATH',
      'FLYCAM_KERNEL',
      'AWS_PROFILE',
      'AWS_CONFIG_FILE',
      'AWS_ENDPOINT_URL',
    ])
      delete env[key];
  }
  return env;
}
let discovery;
action('hardware', () => {
  discovery ??= new Promise((resolve) => {
    execFile(
      python,
      [path.join(runtime, 'accelerator.py')],
      {
        env: workerEnv(),
        cwd: runtime,
        windowsHide: true,
        timeout: 15000,
        maxBuffer: 65536,
      },
      (error, stdout) => {
        try {
          resolve(error ? {} : JSON.parse(stdout));
        } catch {
          resolve({});
        }
      },
    );
  });
  return discovery;
});
function stopWorker() {
  const proc = child;
  if (!proc?.pid || proc.exitCode !== null || proc.cancelled) return;
  proc.cancelled = true;
  if (process.platform === 'win32') {
    try {
      execFileSync(
        path.join(process.env.SystemRoot, 'System32', 'taskkill.exe'),
        ['/PID', String(proc.pid), '/T', '/F'],
        { windowsHide: true, stdio: 'ignore', timeout: 5000 },
      );
      return;
    } catch {
      /* The worker may have already exited. */
    }
  }
  proc.kill();
}
function execute(script, args, input) {
  return new Promise((resolve, reject) => {
    const env = workerEnv();
    const proc = (child = spawn(python, ['-u', path.join(runtime, script), ...args], {
      env,
      cwd: runtime,
      windowsHide: true,
      stdio: 'pipe',
    }));
    let error, url;
    proc.stdin.on('error', () => {});
    proc.stdin.end(input ? JSON.stringify(input) : '');
    proc.stderr.resume();
    createInterface({ input: proc.stdout }).on('line', (line) => {
      let info;
      try {
        info = JSON.parse(line);
      } catch {
        return;
      }
      if (info.error) error = info.error;
      if (info.url) url = info.url;
      if (info.label && !win.isDestroyed()) win.webContents.send('progress', info);
    });
    proc.on('error', () => {
      error = 'Không mở được bộ xử lý. Kiểm tra gói cài đặt.';
    });
    proc.on('close', (code) => {
      child = undefined;
      if (proc.cancelled || proc.killed) return reject(Error('Đã dừng. Có thể chạy lại để tiếp tục.'));
      if (code !== 0 || error)
        return reject(Error(error || 'Bộ xử lý dừng. Kiểm tra bộ nhớ và dung lượng đĩa.'));
      resolve(url);
    });
  });
}
async function openResult(dir, id) {
  const manifest = path.join(dir, 'report.json');
  await regular(manifest);
  const json = await fs.readFile(manifest, 'utf8');
  const report = JSON.parse(json);
  required(
    report.id === id && report.source === (await sum(path.join(project, 'project.json'))),
    'Kết quả thuộc dự án khác.',
  );
  const previews = {};
  for (const [name, expected] of Object.entries(report.files)) {
    required(/^(cloud\.ply|model\.(obj|mtl)|texture\.png|(ortho|dtm|dsm)\.(png|tif))$/.test(name));
    const file = path.join(dir, name);
    await regular(file);
    required((await sum(file)) === expected, 'Tệp sản phẩm đã thay đổi.');
    if (name.endsWith('.png')) previews[name] = await fs.readFile(file);
  }
  last = { dir, report, manifestHash: createHash('sha256').update(json).digest('hex') };
  return { json, previews };
}
action('reopen', async (file) => {
  required(project && path.isAbsolute(file) && path.basename(file) === 'report.json');
  const dir = path.dirname(file),
    id = path.basename(dir, '.ovresult');
  required(uuid.test(id), 'Hãy mở thư mục kết quả gốc.');
  return openResult(dir, id);
});
action('run', async (id, phase) => {
  required(['auto', 'align', 'dem', 'ortho'].includes(phase));
  required(project && uuid.test(id));
  await execute('flight.py', [project, id, '--phase=' + phase, ...(sources ? ['--linked'] : [])], sources);
  const dir = path.join(project, id + '.ovresult');
  return openResult(dir, id);
});
action('cancel', stopWorker);
action('reveal', async () => {
  required(last);
  await shell.openPath(last.dir);
});
action('export', async (name) => {
  required(
    last &&
      path.basename(name) === name &&
      (name === 'report.json' || Object.hasOwn(last.report.files, name)),
  );
  const src = path.join(last.dir, name);
  await regular(src);
  const chosen = await dialog.showSaveDialog(win, { defaultPath: name });
  if (!chosen.canceled) await fs.copyFile(src, chosen.filePath, constants.COPYFILE_EXCL);
});
function canStore() {
  return (
    safeStorage.isEncryptionAvailable() &&
    (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
  );
}
action('forget', async () => {
  await fs.rm(prefs(), { force: true });
});
action('destination', async () => {
  try {
    const { protectedKeys, ...plain } = JSON.parse(await fs.readFile(prefs(), 'utf8'));
    const credentials =
      protectedKeys && canStore()
        ? JSON.parse(safeStorage.decryptString(Buffer.from(protectedKeys, 'base64')))
        : { access: '', secret: '', token: '' };
    return { ...plain, ...credentials };
  } catch (e) {
    if (e.code !== 'ENOENT') throw Error('Không đọc được cấu hình. Nhập lại thông tin S3.');
  }
});
action('publish', async (settings) => {
  required(last && last.report.status === 'complete' && last.report.files['ortho.tif']);
  required(last.manifestHash === (await sum(path.join(last.dir, 'report.json'))), 'Báo cáo đã thay đổi.');
  const {
    access,
    secret,
    token,
    remember,
    endpoint,
    region,
    bucket,
    prefix,
    web,
    pathStyle,
    minZoom,
    maxZoom,
    quality,
  } = settings;
  required(!remember || canStore(), 'Máy chưa có kho khóa bảo vệ. Bỏ chọn lưu khóa.');
  for (const value of [endpoint, web].filter(Boolean)) {
    const u = new URL(value);
    required(
      u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash,
      'Kiểm tra URL HTTPS.',
    );
  }
  const protectedKeys = remember
    ? safeStorage.encryptString(JSON.stringify({ access, secret, token })).toString('base64')
    : undefined;
  const dest = { endpoint, region, bucket, prefix, web, pathStyle, minZoom, maxZoom, quality, remember };
  await fs.writeFile(prefs(), JSON.stringify({ ...dest, protectedKeys }), { mode: 0o600 });
  return execute('publish.py', [last.dir], { ...dest, access, secret, token });
});
app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((wc, p, cb) => cb(false));
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 980,
    minHeight: 640,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('close', stopWorker);
  win.loadFile(page);
});
app.on('window-all-closed', () => app.quit());
