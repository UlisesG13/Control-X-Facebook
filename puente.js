'use strict';

// Baja la prioridad del puente para que Windows siga respondiendo durante
// los lotes largos (ADB, capturas y volcados de UI).
try {
  const os = require('os');
  os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
} catch (e) { /* prioridad no soportada */ }

// Entrada del puente: arranca el servidor del panel y la API.
require('./src/http/server').main().catch(e => {
  console.error('ERROR: ' + e.message);
  process.exit(1);
});
