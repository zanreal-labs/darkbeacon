/* global postMessage */
// Timers of a page in the background run once a minute; a worker's keep their pace.
setInterval(() => postMessage(0), 2000);
