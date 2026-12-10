/* global document, location, window */
// The offline page's retry (offline.html). The address is the page that failed; loading it again is
// the retry. Also when the connection comes back on its own.
document.getElementById('retry').addEventListener('click', () => location.reload());
window.addEventListener('online', () => location.reload());
