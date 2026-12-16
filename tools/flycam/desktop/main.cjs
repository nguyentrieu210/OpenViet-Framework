const { app, BrowserWindow, dialog, ipcMain, safeStorage, shell, session } = require('electron');
const fs = require('node:fs/promises');
const { createReadStream, constants } = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { createHash } = require('node:crypto');
const page = path.join(__dirname, 'dist', 'flycam.html');
const runtime = app.isPackaged ? path.join(process.resourcesPath, 'runtime') : path.resolve(__dirname, '..');
const python = app.isPackaged ? path.join(runtime, 'python.exe') : 'python';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
let win, project, stage, last, child;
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
  await fs.mkdir(path.join(dir, 'images'));
  stage = { id, dir, hashes: [] };
  return true;
});
action('image', async (i, file) => {
  required(stage && stage.hashes.length === i && path.isAbsolute(file));
  await regular(file);
  const to = path.join(stage.dir, 'images', i + '.jpg');
  await fs.copyFile(file, to, constants.COPYFILE_EXCL);
  stage.hashes.push(await sum(to));
});
action('finish', async (json) => {
  const p = JSON.parse(json);
  required(
    stage &&
      p.id === stage.id &&
      p.photos.length === stage.hashes.length &&
      p.photos.every((v, i) => v.sha256 === stage.hashes[i]),
    'Ảnh nguồn đã thay đổi. Hãy nạp lại.',
  );
  await fs.writeFile(path.join(stage.dir, 'project.json'), json, { flag: 'wx' });
  project = stage.dir;
  stage = last = undefined;
  return project;
});
action('activate', async (file) => {
  required(path.isAbsolute(file) && path.basename(file) === 'project.json');
  await regular(file);
  project = path.dirname(file);
  last = undefined;
});
function execute(script, args, input) {
  return new Promise((resolve, reject) => {
    const env = {
      ...process.env,
      OPENBLAS_NUM_THREADS: '1',
      OMP_NUM_THREADS: '2',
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
      if (proc.killed) return reject(Error('Đã dừng. Có thể chạy lại để tiếp tục.'));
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
action('run', async (id) => {
  required(project && uuid.test(id));
  await execute('flight.py', [project, id]);
  const dir = path.join(project, id + '.ovresult');
  return openResult(dir, id);
});
action('cancel', () => {
  child?.kill();
});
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
  win.on('close', () => child?.kill());
  win.loadFile(page);
});
app.on('window-all-closed', () => app.quit());
