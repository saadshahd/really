import { createServer } from "node:http";
import type { IncomingHttpHeaders, Server, ServerResponse } from "node:http";

export interface RecordedRequest {
  readonly url: string | undefined;
  readonly authorization: string | undefined;
  readonly headers: IncomingHttpHeaders;
  readonly body: unknown;
}

const servers: Array<Server> = [];

/** A loopback HTTP server that records each request and answers with the handler. */
export const startStub = async (
  handler: (req: RecordedRequest, res: ServerResponse) => void,
): Promise<{
  readonly baseUrl: string;
  readonly requests: Array<RecordedRequest>;
}> => {
  const requests: Array<RecordedRequest> = [];
  const server = createServer((req, res) => {
    const chunks: Array<Buffer> = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const recorded: RecordedRequest = {
        url: req.url,
        authorization: req.headers.authorization,
        headers: req.headers,
        body: raw === "" ? undefined : JSON.parse(raw),
      };
      requests.push(recorded);
      handler(recorded, res);
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("expected TCP address from loopback stub");
  }
  return { baseUrl: `http://127.0.0.1:${address.port}`, requests };
};

export const closeStubs = (): Promise<Array<void>> =>
  Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve, reject) => {
          server.close((err) => (err ? reject(err) : resolve()));
        }),
    ),
  );

export const respondJson = (
  res: ServerResponse,
  status: number,
  payload: unknown,
): void => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(payload));
};
