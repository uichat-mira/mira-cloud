import { once } from "node:events";
import { createServer } from "node:http";
import { random } from "../../src/identity/platform.js";

// Exercise the real HTTP transport and Pi adapter without an external account.
export async function modelFixture(reply?: (body: string) => Promise<string>) {
  const apiKey = random();
  const requests: string[] = [];
  const model = "sample";
  const server = createServer(async (req, res) => {
    requests.push(req.url ?? "");

    if (req.headers.authorization !== "Bearer " + apiKey || req.headers.cookie)
      return res.writeHead(401).end();
    if (req.method === "GET" && req.url === "/v1/models")
      return res
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ data: [{ id: model, context_window: 4096 }] }));
    if (req.method !== "POST" || req.url !== "/v1/chat/completions")
      return res.writeHead(404).end();
    let body = "";
    for await (const chunk of req) body += String(chunk);
    const delta = { content: reply ? await reply(body) : '{"ok":true}' };
    const usage = { prompt_tokens: 25, completion_tokens: 6, total_tokens: 31 };
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const chunk of [
      { model, choices: [{ index: 0, delta, finish_reason: "stop" }] },
      { model, choices: [], usage },
    ])
      res.write("data: " + JSON.stringify(chunk) + "\n\n");
    return res.end("data: [DONE]\n\n");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing loopback listener");
  return {
    apiKey,
    requests,
    model,
    baseUrl: "http://127.0.0.1:" + address.port + "/v1",
    close: () => server.close(),
  };
}
