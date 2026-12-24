/**
 * Unit tests run offline. Anything that reaches for the network fails loudly
 * here instead of quietly depending on someone else's server being up.
 */
import net from "node:net";

const blocked = (what: string) => () => {
  throw new Error(`Network access is blocked in tests (${what}). Inject a fake instead.`);
};

globalThis.fetch = blocked("fetch") as unknown as typeof fetch;
net.Socket.prototype.connect = blocked("net.Socket.connect") as unknown as typeof net.Socket.prototype.connect;
