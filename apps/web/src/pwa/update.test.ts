// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** A worker the page talks to: its state, and what the page posts to it. */
class FakeWorker extends EventTarget {
  state: ServiceWorkerState = 'installing';
  postMessage = vi.fn();
  become(state: ServiceWorkerState) {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }
}

/** The registration: `update()` asks the server for /sw.js, which `onUpdate` answers. */
class FakeRegistration extends EventTarget {
  waiting: FakeWorker | null = null;
  installing: FakeWorker | null = null;
  onUpdate = () => {};
  update = vi.fn(async () => this.onUpdate());
  /** A new /sw.js: installing now, installed (waiting) a moment later. */
  serveNewWorker(worker = new FakeWorker()) {
    this.onUpdate = () => {
      this.installing = worker;
      this.dispatchEvent(new Event('updatefound'));
      setTimeout(() => {
        this.installing = null;
        this.waiting = worker;
        worker.become('installed');
      }, 200);
    };
    return worker;
  }
}

const realLocation = window.location;
let registration: FakeRegistration;
let container: EventTarget & { controller: object | null; getRegistration(): Promise<FakeRegistration> };
let reload: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  registration = new FakeRegistration();
  container = Object.assign(new EventTarget(), {
    controller: {},
    getRegistration: async () => registration,
  });
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: container });
  reload = vi.fn();
  Object.defineProperty(window, 'location', { configurable: true, value: { ...realLocation, reload } });
});

afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(window, 'location', { configurable: true, value: realLocation });
  Reflect.deleteProperty(navigator, 'serviceWorker');
});

/** The new worker takes over (it got SKIP_WAITING): the browser says so with `controllerchange`. */
const takeOver = () => container.dispatchEvent(new Event('controllerchange'));

describe('Reload on "Darkbeacon was updated"', () => {
  it('reloads once into the new version when the new worker is only found on the press', async () => {
    const { reloadForUpdate } = await import('./update');
    const worker = registration.serveNewWorker();
    const pressed = reloadForUpdate();
    await vi.advanceTimersByTimeAsync(250);
    await pressed;
    expect(registration.update).toHaveBeenCalledTimes(1);
    expect(worker.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    // Not before the new worker controls the page: reloaded earlier, it would wait and ask again.
    expect(reload).not.toHaveBeenCalled();
    takeOver();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('lets a worker that already waits take over, then reloads', async () => {
    const { reloadForUpdate } = await import('./update');
    const worker = new FakeWorker();
    worker.state = 'installed';
    registration.waiting = worker;
    await reloadForUpdate();
    expect(registration.update).not.toHaveBeenCalled();
    expect(worker.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    takeOver();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads anyway when the new worker does not take over', async () => {
    const { reloadForUpdate } = await import('./update');
    registration.serveNewWorker();
    const pressed = reloadForUpdate();
    await vi.advanceTimersByTimeAsync(250);
    await pressed;
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(4_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads at once when there is no new worker, and a second press does not wait on the first', async () => {
    const { reloadForUpdate, FIND_WORKER_MS } = await import('./update');
    await reloadForUpdate();
    expect(registration.update).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
    // A worker that never finishes installing: the press still reloads, after FIND_WORKER_MS.
    registration.onUpdate = () => {
      registration.installing = new FakeWorker();
      registration.dispatchEvent(new Event('updatefound'));
    };
    const pressed = reloadForUpdate();
    await vi.advanceTimersByTimeAsync(FIND_WORKER_MS);
    await pressed;
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('reloads at once without a service worker', async () => {
    container.controller = null;
    const { reloadForUpdate } = await import('./update');
    await reloadForUpdate();
    expect(registration.update).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('a new worker waiting', () => {
  it('takes over quietly on a page that is the new version already: no second notice', async () => {
    const { settleWaitingWorker, onUpdateReady } = await import('./update');
    const announced = vi.fn();
    onUpdateReady(announced);
    const worker = new FakeWorker();
    await settleWaitingWorker(worker as unknown as ServiceWorker, async () => true);
    expect(worker.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(announced).not.toHaveBeenCalled();
    // Taking over does not reload a page that did not ask for it.
    takeOver();
    expect(reload).not.toHaveBeenCalled();
  });

  it('offers the reload on an older page, or when the server cannot be asked', async () => {
    const { settleWaitingWorker, onUpdateReady } = await import('./update');
    const announced = vi.fn();
    onUpdateReady(announced);
    const worker = new FakeWorker();
    await settleWaitingWorker(worker as unknown as ServiceWorker, async () => false);
    await settleWaitingWorker(worker as unknown as ServiceWorker, async () => {
      throw new Error('offline');
    });
    expect(worker.postMessage).not.toHaveBeenCalled();
    expect(announced).toHaveBeenCalledTimes(2);
  });
});
