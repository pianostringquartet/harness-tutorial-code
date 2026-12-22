import { createInterface } from "node:readline/promises";

const model = "gpt-6-luna";
const apiKey = process.env.OPENAI_API_KEY ?? "";
if (!apiKey) {
  console.error("Set OPENAI_API_KEY in your .env file.");
  process.exit(1);
}

const cli = createInterface({ input: process.stdin, output: process.stdout });

const gateway = {
  async receive(): Promise<string> {
    return cli.question("you> ");
  },

  send(result: ModelCallResult) {
    if (result.kind === "success") {
      console.log(`assistant> ${result.text}`);
    } else {
      console.error(`error> ${result.reason}`);
    }
  }
};

type ModelCall = {
  model: string;
  input: string;
};

function prepareSingleModelCall(
  model: string,
  userInput: string
): ModelCall {
  return {
    model,
    input: userInput
  };
}

function makeModelCall(
  modelCall: ModelCall,
  apiKey: string
): Promise<Response> {
  return fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(modelCall),
    signal: AbortSignal.timeout(60_000)
  });
}

type ModelCallResult =
  | { kind: "success"; text: string }
  | { kind: "failure"; reason: string };

async function handleModelCallResult(
  pendingResponse: Promise<Response>
): Promise<ModelCallResult> {
  let response: Response;

  // 1. Did we receive a response?
  try {
    response = await pendingResponse;
  } catch {
    return { kind: "failure", reason: "Couldn't get a response." };
  }

  // 2. Did the HTTP request succeed?
  if (!response.ok) {
    return { kind: "failure", reason: `HTTP error ${response.status}` };
  }

  // 3. Parse the JSON.
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { kind: "failure", reason: "Couldn't read the response." };
  }

  // 4. Extract the assistant's message
  return parseOpenAIResponse(body);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseOpenAIResponse(body: unknown): ModelCallResult {
  if (!isRecord(body) || typeof body.status !== "string" || !Array.isArray(body.output)) {
    return { kind: "failure", reason: "Invalid model response." };
  }

  if (body.status !== "completed") {
    return { kind: "failure", reason: "The model response did not complete." };
  }

  const textParts: string[] = [];

  for (const item of body.output) {
    if (!isRecord(item) || item.type !== "message" ||
        item.role !== "assistant" || !Array.isArray(item.content)) {
      continue;
    }

    for (const part of item.content) {
      if (!isRecord(part)) continue;
      if (part.type === "output_text" && typeof part.text === "string") {
        textParts.push(part.text);
      }
      if (part.type === "refusal" && typeof part.refusal === "string") {
        textParts.push(part.refusal);
      }
    }
  }

  const text = textParts.join("\n");
  if (text.trim() === "") {
    return { kind: "failure", reason: "The model returned no assistant text." };
  }

  return { kind: "success", text };
}

async function main() {
  while (true) {
    const userInput = await gateway.receive();

    const modelCall = prepareSingleModelCall(model, userInput);

    const pendingResponse = makeModelCall(modelCall, apiKey);

    const result = await handleModelCallResult(pendingResponse);

    gateway.send(result);
  }
}

try {
  await main();
} finally {
  cli.close();
}
