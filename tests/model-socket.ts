import { socketFetch } from "./socket.ts";
if (process.env.TEST_MODEL_SOCKET)
  globalThis.fetch = ((url: string, init: RequestInit) =>
    socketFetch(process.env.TEST_MODEL_SOCKET!, url, init)) as typeof fetch;
