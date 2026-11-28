import { createServer, type IncomingMessage, type ServerResponse, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { chatJSON, LLMError, withModelProvider } from "../src/llm.js";

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

type Body = Record<string, unknown>;

/** A stand-in chat completions endpoint that records each request body and answers with `reply`. */
async function stub(reply: (body: Body, res: ServerResponse) => void) {
  const bodies: Body[] = [];
  const server = createServer(async (req: IncomingMessage, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw) as Body;
    bodies.push(body);
    res.setHeader("Content-Type", "application/json");
    reply(body, res);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { baseUrl: `http://127.0.0.1:${port}/v1`, bodies };
}

const ok = (res: ServerResponse) => res.end(JSON.stringify({ choices: [{ message: { content: '{"moments":[]}' } }] }));

function badRequest(res: ServerResponse, param: string, message: string) {
  res.statusCode = 400;
  res.end(JSON.stringify({ error: { message, type: "invalid_request_error", param, code: "unsupported_parameter" } }));
}

/** Answers like an OpenAI reasoning model: no max_tokens, and only the default temperature. */
function reasoningModel(body: Body, res: ServerResponse) {
  if ("max_tokens" in body) {
    return badRequest(res, "max_tokens", "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.");
  }
  if ("temperature" in body && body.temperature !== 1) {
    return badRequest(res, "temperature", "Unsupported value: 'temperature' does not support 0 with this model. Only the default (1) value is supported.");
  }
  ok(res);
}

const ask = (baseUrl: string) =>
  withModelProvider({ baseUrl, model: "gpt-5-mini" }, () =>
    chatJSON({ temperature: 0, maxTokens: 4096, messages: [{ role: "user", content: "hi" }] }),
  );

describe("chatJSON and OpenAI reasoning models", () => {
  it("retries once with max_completion_tokens and no temperature after a 400 naming them", async () => {
    const { baseUrl, bodies } = await stub(reasoningModel);
    const { parsed } = await ask(baseUrl);
    expect(parsed).toEqual({ moments: [] });
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toMatchObject({ max_tokens: 4096, temperature: 0 });
    expect(bodies[1]).toMatchObject({ max_completion_tokens: 4096 });
    expect(bodies[1]).not.toHaveProperty("max_tokens");
    expect(bodies[1]).not.toHaveProperty("temperature");
    // Nothing else in the request changes.
    const { max_tokens: _a, temperature: _b, ...firstRest } = bodies[0];
    const { max_completion_tokens: _c, ...secondRest } = bodies[1];
    expect(secondRest).toEqual(firstRest);
  });

  it("sends the request unchanged, once, to a model that accepts it", async () => {
    const { baseUrl, bodies } = await stub((_body, res) => ok(res));
    await ask(baseUrl);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ max_tokens: 4096, temperature: 0 });
    expect(bodies[0]).not.toHaveProperty("max_completion_tokens");
  });

  it("does not retry a 400 about something else", async () => {
    const { baseUrl, bodies } = await stub((_body, res) => badRequest(res, "messages", "Invalid 'messages'."));
    const err = await ask(baseUrl).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LLMError);
    expect((err as LLMError).upstreamStatus).toBe(400);
    expect(bodies).toHaveLength(1);
  });
});