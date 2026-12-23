import { existsSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { DatabaseSync } from "node:sqlite";

const model = "gpt-6-luna";
const apiKey = process.env.OPENAI_API_KEY ?? "";
if (!apiKey) {
  console.error("Set OPENAI_API_KEY in your .env file.");
  process.exit(1);
}

const database = new DatabaseSync("lesson-2.sqlite3");
database.exec("BEGIN IMMEDIATE");
const firstStart = !database.prepare(
  "SELECT 1 FROM sqlite_schema WHERE name = 'conversation_history'"
).get();
database.exec(`
  CREATE TABLE IF NOT EXISTS conversation_history (
    id INTEGER PRIMARY KEY,
    timestamp TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS logs (
    id INTEGER PRIMARY KEY,
    timestamp TEXT NOT NULL,
    user_message_id INTEGER NOT NULL REFERENCES conversation_history(id),
    event TEXT NOT NULL,
    details TEXT
  );
`);
if (firstStart && existsSync("lesson-2.sqlite")) importPreviousHistory();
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

type Message = {
  role: "user" | "assistant";
  content: string;
};

function saveMessage(
  role: Message["role"],
  content: string
): number {
  const result = database.prepare(
    "INSERT INTO conversation_history (role, content) VALUES (?, ?)"
  ).run(role, content);

  return Number(result.lastInsertRowid);
}

function loadConversationHistory(): Message[] {
  return database.prepare(
    "SELECT role, content FROM conversation_history ORDER BY id"
  ).all() as Message[];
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

type ModelCall = {
  model: string;
  input: Message[];
};

function prepareSingleModelCall(
  model: string,
  history: Message[]
): ModelCall {
  return {
    model,
    input: history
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
  pendingResponse: Promise<Response>,
  userMessageId: number
): Promise<ModelCallResult> {
  let response: Response;

  // 1. Did we receive a response?
  try {
    response = await pendingResponse;
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      logEvent(userMessageId, "model_call_timed_out");
      return { kind: "failure", reason: "The request timed out." };
    }

    logEvent(userMessageId, "model_call_failed");
    return { kind: "failure", reason: "Couldn't get a response." };
  }

  logEvent(
    userMessageId,
    "model_response_received",
    `HTTP ${response.status}`
  );

  // 2. Did the HTTP request succeed?
  if (!response.ok) {
    logEvent(
      userMessageId,
      "model_call_failed",
      `HTTP ${response.status}`
    );

    return { kind: "failure", reason: `HTTP error ${response.status}` };
  }

  // 3. Parse the JSON.
  let body: unknown;

  try {
    body = await response.json();
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      logEvent(userMessageId, "model_call_timed_out", "Reading response body");
      return { kind: "failure", reason: "The request timed out." };
    }

    if (error instanceof SyntaxError) {
      logEvent(userMessageId, "response_parsing_failed", "Invalid JSON");
    } else {
      logEvent(userMessageId, "response_read_failed");
    }

    return { kind: "failure", reason: "Couldn't read the response." };
  }

  // 4. Extract the assistant's message.
  const result = parseOpenAIResponse(body);

  if (result.kind === "success") {
    logEvent(userMessageId, "model_call_succeeded");
  } else if (isRecord(body) && body.status === "incomplete") {
    logEvent(userMessageId, "model_response_incomplete", result.reason);
  } else {
    logEvent(userMessageId, "response_parsing_failed", result.reason);
  }

  return result;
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

    const userMessageId = saveMessage("user", userInput);

    logEvent(userMessageId, "user_message_received");

    const history = loadConversationHistory();

    const modelCall = prepareSingleModelCall(model, history);

    logEvent(userMessageId, "model_call_started");

    const pendingResponse = makeModelCall(modelCall, apiKey);

    const result = await handleModelCallResult(
      pendingResponse,
      userMessageId
    );

    if (result.kind === "success") {
      saveMessage("assistant", result.text);
    }

    gateway.send(result);
  }
}

// Copy an earlier download's conversation once. Keep the original file intact.
function importPreviousHistory() {
  const previous = new DatabaseSync("lesson-2.sqlite", { readOnly: true });
  try {
    previous.exec("BEGIN");
    const save = database.prepare(
      "INSERT INTO conversation_history (id, timestamp, role, content) VALUES (?, ?, ?, ?)"
    );
    for (const row of previous.prepare("SELECT * FROM messages").all()) {
      save.run(row.id, row.timestamp, row.role, row.content);
    }
    const log = database.prepare(
      "INSERT INTO logs (id, timestamp, user_message_id, event, details) VALUES (?, ?, ?, ?, ?)"
    );
    for (const row of previous.prepare("SELECT * FROM logs").all()) {
      log.run(row.id, row.timestamp, row.user_message_id, row.event, row.details);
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
