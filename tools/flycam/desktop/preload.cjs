const { contextBridge, ipcRenderer, webUtils } = require('electron');
const call = (channel, ...args) => ipcRenderer.invoke(channel, ...args);
contextBridge.exposeInMainWorld('flycamNative', {
  begin: (id) => call('begin', id),
  image: (i, file) => call('image', i, webUtils.getPathForFile(file)),
  finish: (json) => call('finish', json),
  activate: (file) => call('activate', webUtils.getPathForFile(file)),
  reopen: (file) => call('reopen', webUtils.getPathForFile(file)),
  run: (id) => call('run', id),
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
