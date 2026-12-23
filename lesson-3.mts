import { existsSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { DatabaseSync } from "node:sqlite";

const model = "gpt-6-luna";
const apiKey = process.env.OPENAI_API_KEY ?? "";
if (!apiKey) {
  console.error("Set OPENAI_API_KEY in your .env file.");
  process.exit(1);
}

const database = new DatabaseSync("lesson-3.sqlite3");
database.exec("BEGIN IMMEDIATE");
const firstStart = !database.prepare(
  "SELECT 1 FROM sqlite_schema WHERE name = 'conversation_history'"
).get();
database.exec(`
  CREATE TABLE IF NOT EXISTS conversation_history (
    id INTEGER PRIMARY KEY,
    timestamp TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    item TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS logs (
    id INTEGER PRIMARY KEY,
    timestamp TEXT NOT NULL,
    user_message_id INTEGER NOT NULL REFERENCES conversation_history(id),
    event TEXT NOT NULL,
    details TEXT
  );
`);
if (firstStart && existsSync("lesson-3.sqlite")) importPreviousHistory();
database.exec("COMMIT");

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

function saveMessage(role: "user" | "assistant", content: string): number {
  return saveHistoryItems([{ role, content }]);
}

// One row per item. One INSERT keeps the tool request and result together.
function saveHistoryItems(items: unknown[], timestamp: string | null = null): number {
  const result = database.prepare(`
    INSERT INTO conversation_history (item, timestamp)
    SELECT value, COALESCE(?, CURRENT_TIMESTAMP) FROM json_each(?) ORDER BY key
  `).run(timestamp, JSON.stringify(items));
  return Number(result.lastInsertRowid);
}

function loadConversationHistory(): unknown[] {
  const rows = database.prepare(
    "SELECT item FROM conversation_history ORDER BY id"
  ).all();
  return rows.map(row => JSON.parse(String(row.item)));
}

function logEvent(
  userMessageId: number,
  event: string,
  details: string | null = null
) {
  database.prepare(`
    INSERT INTO logs (timestamp, user_message_id, event, details)
    VALUES (CURRENT_TIMESTAMP, ?, ?, ?)
  `).run(userMessageId, event, details);
}

function getUserLocalTime() {
  return new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit"
  });
}

const toolDefinitions = [{
  type: "function",
  name: "getUserLocalTime",
  description: "Get the current time on the user's computer.",
  parameters: {
    type: "object",
    properties: {},
    required: [],
    additionalProperties: false
  }
}];

type ModelCall = {
  model: string;
  tools: typeof toolDefinitions;
  input: unknown[];
  tool_choice?: string;
};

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
    body: JSON.stringify({
      instructions: "Check the clock once for each request for the current time. For a previous reading, use the saved tool result.",
      parallel_tool_calls: false,
      ...modelCall
    }),
    signal: AbortSignal.timeout(60_000)
  });
}

type ModelCallResult =
  | { kind: "success"; text: string }
  | { kind: "failure"; reason: string };

type ToolRequestResult = {
  kind: "tool_request";
  toolRequest: { name: "getUserLocalTime"; call_id: string };
  output: unknown[];
};

type LogRunEvent = (event: string, call_id?: string, detail?: string) => void;

async function handleModelCallResult(
  pendingResponse: Promise<Response>,
  logRunEvent: LogRunEvent
): Promise<ModelCallResult | ToolRequestResult> {
  let response: Response;

  // 1. Did we receive a response?
  try {
    response = await pendingResponse;
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      logRunEvent("model_call_timed_out");
      return { kind: "failure", reason: "The request timed out." };
    }

    logRunEvent("model_call_failed");
    return { kind: "failure", reason: "Couldn't get a response." };
  }

  logRunEvent("model_response_received", undefined, `HTTP ${response.status}`);

  // 2. Did the HTTP request succeed?
  if (!response.ok) {
    logRunEvent("model_call_failed", undefined, `HTTP ${response.status}`);

    return { kind: "failure", reason: `HTTP error ${response.status}` };
  }

  // 3. Parse the JSON.
  let body: unknown;

  try {
    body = await response.json();
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      logRunEvent("model_call_timed_out", undefined, "Reading response body");
      return { kind: "failure", reason: "The request timed out." };
    }

    if (error instanceof SyntaxError) {
      logRunEvent("response_parsing_failed", undefined, "Invalid JSON");
    } else {
      logRunEvent("response_read_failed");
    }

    return { kind: "failure", reason: "Couldn't read the response." };
  }

  // 4. Look for a tool request or an assistant message.
  const result = parseOpenAIResponse(body);

  if (result.kind !== "failure") {
    logRunEvent("model_call_succeeded");
  } else if (isRecord(body) && body.status === "incomplete") {
    logRunEvent("model_response_incomplete", undefined, result.reason);
  } else {
    logRunEvent("response_parsing_failed", undefined, result.reason);
  }

  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseOpenAIResponse(body: unknown): ModelCallResult | ToolRequestResult {
  if (!isRecord(body) || typeof body.status !== "string" || !Array.isArray(body.output)) {
    return { kind: "failure", reason: "Invalid model response." };
  }

  if (body.status !== "completed") {
    return { kind: "failure", reason: "The model response did not complete." };
  }

  const requests = body.output.filter(item => isRecord(item) && item.type === "function_call");
  if (requests.length) {
    const request = requests[0];
    if (requests.length !== 1 || request.name !== "getUserLocalTime" ||
        typeof request.call_id !== "string" || !request.call_id ||
        typeof request.arguments !== "string" || !/^\s*\{\s*\}\s*$/.test(request.arguments)) {
      return { kind: "failure", reason: "Unexpected tool request." };
    }
    return {
      kind: "tool_request",
      toolRequest: { name: request.name, call_id: request.call_id },
      output: body.output
    };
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

async function run(userMessageId: number): Promise<ModelCallResult> {
  const run_id = crypto.randomUUID();

  function logRunEvent(event: string, call_id?: string, detail?: string) {
    const details = JSON.stringify({ run_id, call_id, detail });
    logEvent(userMessageId, event, details);

    // Show the events from the exercise alongside the conversation.
    if (event === "model_call_started" || call_id) {
      console.error(event, details);
    }
  }

  async function callModel(request: ModelCall) {
    logRunEvent("model_call_started");
    return handleModelCallResult(makeModelCall(request, apiKey), logRunEvent);
  }

  logRunEvent("user_message_received");

  const conversationHistory = loadConversationHistory();
  const firstModelCall = {
    model,
    tools: toolDefinitions,
    input: conversationHistory
  };

  const firstModelResponse = await callModel(firstModelCall);
  if (firstModelResponse.kind !== "tool_request") return firstModelResponse;

  const { toolRequest } = firstModelResponse;
  logRunEvent("tool_requested", toolRequest.call_id);
  const userLocalTime = getUserLocalTime();
  logRunEvent("tool_returned", toolRequest.call_id);

  const toolResult = {
    type: "function_call_output",
    call_id: toolRequest.call_id,
    output: userLocalTime
  };

  saveHistoryItems([...firstModelResponse.output, toolResult]);

  const secondModelCall = {
    model,
    tools: toolDefinitions,
    tool_choice: "none",
    input: loadConversationHistory()
  };

  const secondModelResponse = await callModel(secondModelCall);
  if (secondModelResponse.kind === "tool_request") {
    return { kind: "failure", reason: "Unexpected second tool request." };
  }
  return secondModelResponse;
}

async function main() {
  while (true) {
    const userInput = await gateway.receive();

    const userMessageId = saveMessage("user", userInput);

    const result = await run(userMessageId);

    if (result.kind === "success") {
      saveMessage("assistant", result.text);
    }

    gateway.send(result);
  }
}

// Copy an earlier download's conversation once. Keep the original file intact.
function importPreviousHistory() {
  const previous = new DatabaseSync("lesson-3.sqlite", { readOnly: true });
  try {
    previous.exec("BEGIN");
    const hadTools = previous.prepare(
      "SELECT 1 FROM sqlite_schema WHERE name = 'tool_exchanges'"
    ).get();
    const tools = hadTools
      ? previous.prepare("SELECT items FROM tool_exchanges WHERE user_message_id = ?")
      : null;
    const historyIds = new Map<number, number>();
    for (const row of previous.prepare("SELECT * FROM messages ORDER BY id").all()) {
      const { role, content, timestamp } = row;
      const id = saveHistoryItems([{ role, content }], String(timestamp));
      historyIds.set(Number(row.id), id);
      const exchange = tools?.get(row.id);
      if (exchange) {
        const items: unknown = JSON.parse(String(exchange.items));
        if (!Array.isArray(items)) throw new Error("Invalid tool exchange.");
        saveHistoryItems(items, String(timestamp));
      }
    }
    const log = database.prepare(
      "INSERT INTO logs (id, timestamp, user_message_id, event, details) VALUES (?, ?, ?, ?, ?)"
    );
    for (const row of previous.prepare("SELECT * FROM logs").all()) {
      const id = historyIds.get(Number(row.user_message_id));
      if (id === undefined) throw new Error("Missing user message for log entry.");
      log.run(row.id, row.timestamp, id, row.event, row.details);
    }
  } finally {
    previous.close();
  }
}

try {
  await main();
} finally {
  cli.close();
  database.close();
}
