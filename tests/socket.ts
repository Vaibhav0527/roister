import { request } from "node:http";
export async function socketFetch(
  socketPath: string,
  url: string,
  options: RequestInit = {},
) {
  const input = new Request(url, options),
    body = Buffer.from(await input.arrayBuffer());
  return new Promise<Response>((resolve, reject) => {
    const parsed = new URL(url);
    const req = request(
      {
        socketPath,
        path: parsed.pathname + parsed.search,
        method: input.method,
        headers: Object.fromEntries(input.headers),
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (b) => chunks.push(b));
        res.on("end", () =>
          resolve(
            new Response(Buffer.concat(chunks), {
              status: res.statusCode,
              headers: res.headers as any,
            }),
          ),
        );
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}
