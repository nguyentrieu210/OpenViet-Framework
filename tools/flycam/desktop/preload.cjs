const { contextBridge, ipcRenderer, webUtils } = require('electron');
const call = (channel, ...args) => ipcRenderer.invoke(channel, ...args);
contextBridge.exposeInMainWorld('flycamNative', {
  hardware: () => call('hardware'),
  begin: (id) => call('begin', id),
  image: (i, file, prior, thumb) =>
    call('image', i, prior == null ? webUtils.getPathForFile(file) : '', prior, thumb),
  finish: (json) => call('finish', json),
  activate: (file, expected) => call('activate', webUtils.getPathForFile(file), expected),
  reopen: (file) => call('reopen', webUtils.getPathForFile(file)),
  run: (id, phase) => call('run', id, phase),
  exportFile: (name) => call('export', name),
  reveal: () => call('reveal'),
  cancel: () => call('cancel'),
  destination: () => call('destination'),
  forget: () => call('forget'),
  publish: (settings) => call('publish', settings),
  subscribe: (callback) => {
    const listener = (_, event) => callback(event);
    ipcRenderer.on('progress', listener);
    return () => ipcRenderer.removeListener('progress', listener);
  },
});
