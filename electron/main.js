import { app, BrowserWindow, ipcMain, dialog } from 'electron';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { createIndexer } from './indexer.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const isDev = !app.isPackaged;

let win = null;
let indexer = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 900,
    title: 'Semantic Highlight',
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (isDev) {
    win.loadURL('http://localhost:5173');
  } else {
    win.loadFile(join(__dirname, '../dist/index.html'));
  }
}

app.whenReady().then(async () => {
  indexer = createIndexer(process.env.OPENAI_API_KEY ?? null);
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ── IPC handlers ──

ipcMain.handle('open-folder', async () => {
  const { filePaths, canceled } = await dialog.showOpenDialog(win, {
    properties: ['openDirectory'],
    title: 'Open Project Folder',
  });
  if (canceled || !filePaths[0]) return null;

  const projectPath = filePaths[0];

  const send = (channel, data) => {
    if (win && !win.isDestroyed()) win.webContents.send(channel, data);
  };

  try {
    await indexer.openProject(projectPath, {
      onModelProgress: (info) => send('index-progress', { stage: 'model', ...info }),
      onFileStart:     (info) => send('index-start', info),
      onFileProgress:  (info) => send('index-progress', { stage: 'file', ...info }),
      onFileChanged:   (info) => send('file-changed', info),
      onIndexDone:     ()     => send('index-done', indexer.getStats()),
    });
    return { path: projectPath };
  } catch (e) {
    console.error('open-folder error:', e);
    send('index-done', { error: e.message });
    return null;
  }
});

ipcMain.handle('search', async (_, { query }) => {
  try {
    return await indexer.search(query);
  } catch (e) {
    console.error('search error:', e);
    return [];
  }
});

ipcMain.handle('get-chunks', async (_, { path: filePath }) => {
  try {
    return indexer.getFileChunks(filePath);
  } catch (e) {
    console.error('get-chunks error:', e);
    return [];
  }
});

ipcMain.handle('reindex', async () => {
  const send = (channel, data) => {
    if (win && !win.isDestroyed()) win.webContents.send(channel, data);
  };
  try {
    await indexer.reindex((info) => send('index-progress', { stage: 'file', ...info }));
    send('index-done', indexer.getStats());
  } catch (e) {
    console.error('reindex error:', e);
  }
});

ipcMain.handle('get-stats', () => indexer.getStats());
