// A mentés visszaolvasása külön szálon (backupFile.js: verifyBackup), hogy a kicsomagolás ne akassza meg a botot.
const { parentPort, workerData } = require('node:worker_threads');
const { readBackup } = require('./backupFile');

readBackup(workerData.filePath)
  .then(({ summary }) => parentPort.postMessage({ summary }))
  .catch((error) => parentPort.postMessage({ error: error.message }));
