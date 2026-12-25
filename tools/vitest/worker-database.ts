// Points TEST_DATABASE_URL at this worker's own database, which global-setup.ts created.
const url = process.env.TEST_DATABASE_URL;
const suffix = `_test_${process.env.VITEST_POOL_ID}`;
if (url && !new URL(url).pathname.endsWith(suffix)) {
  const own = new URL(url);
  own.pathname += suffix;
  process.env.TEST_DATABASE_URL = own.href;
}

export {};
