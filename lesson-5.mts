import { setTimeout as delay } from "node:timers/promises";
import { createInterface } from "node:readline/promises";
import { DatabaseSync } from "node:sqlite";

const model = "gpt-6-luna";
const apiKey = process.env.OPENAI_API_KEY ?? "";
if (!apiKey) {
  console.error("Set OPENAI_API_KEY in your .env file.");
  process.exit(1);
}

const database = new DatabaseSync("lesson-5.sqlite3");
database.exec(`
  CREATE TABLE IF NOT EXISTS queue (
    id INTEGER PRIMARY KEY,
    mode TEXT NOT NULL CHECK (mode IN ('queue', 'steer', 'queue_next')),
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending', 'running', 'incorporated', 'completed', 'failed')),
    run_id TEXT,
    user_message_id INTEGER UNIQUE REFERENCES conversation_history(id),
    content TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS conversation_history (
    id INTEGER PRIMARY KEY,
    timestamp TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    item TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS logs (
    id INTEGER PRIMARY KEY,
    timestamp TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    work_item_id INTEGER REFERENCES queue(id),
    user_message_id INTEGER REFERENCES conversation_history(id),
    event TEXT NOT NULL,
    details TEXT
  );
`);

function transaction<T>(write: () => T): T {
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = write();
    database.exec("COMMIT");
    return result;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

const cli = createInterface({ input: process.stdin, output: process.stdout });
const lines = cli[Symbol.asyncIterator]();
cli.setPrompt("you> ");

// Keep the current line of input visible when a reply arrives.
function printLine(text: string) {
  if (cli.terminal) {
    process.stdout.clearLine(0);
    process.stdout.cursorTo(0);
  }
  console.log(text);
  if (cli.terminal && !inputClosed) cli.prompt(true);
}

type UserInput = { mode: "queue" | "steer"; content: string };

const gateway = {
  async receive(): Promise<UserInput | undefined> {
    if (cli.terminal) cli.prompt();
    const line = await lines.next();
    if (line.done) return undefined;
    const steer = /^\/steer\s+(.+)$/.exec(line.value);
    if (steer) return { mode: "steer", content: steer[1] };
    return { mode: "queue", content: line.value };
  },

  tooLateToSteer() {
    printLine("Too late to steer. I’ve moved your message to the front of the queue.");
  },

  send(result: ModelCallResult) {
    printLine(result.kind === "success" ? `assistant> ${result.text}` : `error> ${result.reason}`);
  }
};

type WorkItem = {
  id: number;
  content: string;
  user_message_id: number | null;
  run_id: string | null;
};

// One CLI, one worker. SQLite holds the work, even while the CLI is closed.
let inputClosed = false;
let wakeWorker: (() => void) | undefined;

const queue = {
  enqueue(message: UserInput) {
    const mode = transaction(() => {
      const tooLate = message.mode === "steer" &&
        !database.prepare("SELECT 1 FROM queue WHERE status = 'running'").get();
      const mode = tooLate ? "queue_next" : message.mode;
      const item = database.prepare(
        "INSERT INTO queue (mode, content) VALUES (?, ?)"
      ).run(mode, message.content);
      database.prepare(
        "INSERT INTO logs (work_item_id, event) VALUES (?, 'user_message_received')"
      ).run(item.lastInsertRowid);
      return mode;
    });
    if (mode === "queue_next") gateway.tooLateToSteer();
    wakeWorker?.();
  },

  async nextPending(): Promise<WorkItem | undefined> {
    while (true) {
      const item = database.prepare(`
        SELECT * FROM queue WHERE status = 'pending' AND mode != 'steer'
        ORDER BY (mode = 'queue_next') DESC, id LIMIT 1
      `).get() as WorkItem | undefined;
      if (item || inputClosed) return item;
      await new Promise<void>(resolve => { wakeWorker = resolve; });
      wakeWorker = undefined;
    }
  },

  pendingSteeringMessages() {
    return database.prepare(`
      SELECT id, content FROM queue WHERE status = 'pending' AND mode = 'steer' ORDER BY id
    `).all() as { id: number; content: string }[];
  },

  markIncorporated(workItemId: number, userMessageId: number) {
    const result = database.prepare(`
      UPDATE queue SET status = 'incorporated', user_message_id = ?
      WHERE id = ? AND status = 'pending' AND mode = 'steer'
    `).run(userMessageId, workItemId);
    if (result.changes !== 1) throw new Error("Steering message was no longer pending.");
  },

  queueLateSteeringMessages() {
    return database.prepare(`
      UPDATE queue SET mode = 'queue_next' WHERE status = 'pending' AND mode = 'steer'
    `).run().changes;
  }
};

function markWorkItemRunning(workItemId: number, userMessageId: number, runId: string) {
  const result = database.prepare(`
    UPDATE queue SET status = 'running', user_message_id = ?, run_id = ?
    WHERE id = ? AND status = 'pending'
  `).run(userMessageId, runId, workItemId);
  if (result.changes !== 1) throw new Error("Work item was already claimed.");
}

function finishWorkItem(workItemId: number, status: "completed" | "failed") {
  const result = database.prepare(
    "UPDATE queue SET status = ? WHERE id = ? AND status = 'running'"
  ).run(status, workItemId);
  if (result.changes !== 1) throw new Error("Work item was no longer running.");
}

function saveMessage(role: "user" | "assistant", content: string): number {
  return saveHistoryItems([{ role, content }]);
}

// One row per item. One INSERT keeps the tool request and result together.
function saveHistoryItems(items: unknown[]): number {
  const result = database.prepare(`
    INSERT INTO conversation_history (item)
    SELECT value FROM json_each(?) ORDER BY key
  `).run(JSON.stringify(items));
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
    INSERT INTO logs (work_item_id, user_message_id, event, details)
    SELECT id, user_message_id, ?, ? FROM queue WHERE user_message_id = ?
  `).run(event, details, userMessageId);
}

async function getUserLocalTime() {
  await delay(5_000); // Give the reader time to send Message B.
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

async function run(userMessageId: number, run_id: string): Promise<ModelCallResult> {
  function logRunEvent(event: string, call_id?: string, detail?: string) {
    const details = JSON.stringify({ run_id, call_id, detail });
    logEvent(userMessageId, event, details);

    // Show the events from the exercise alongside the conversation.
    if (event === "model_call_started" || call_id) {
      printLine(`${event} ${details}`);
    }
  }

  async function callModel(request: ModelCall) {
    logRunEvent("model_call_started");
    return handleModelCallResult(makeModelCall(request, apiKey), logRunEvent);
  }

  function applySteeringMessages() {
    const applied: number[] = [];
    transaction(() => {
      for (const message of queue.pendingSteeringMessages()) {
        const id = saveMessage("user", message.content);
        queue.markIncorporated(message.id, id);
        logEvent(id, "steering_applied", JSON.stringify({ run_id }));
        applied.push(id);
      }
    });
    for (const user_message_id of applied) {
      printLine(`steering_applied ${JSON.stringify({ run_id, user_message_id })}`);
    }
  }

  // A steering message may follow the clock reading in an interrupted run.
  const savedClockResult = database.prepare(`
    SELECT 1 FROM conversation_history
    WHERE id > ? AND json_extract(item, '$.type') = 'function_call_output'
  `).get(userMessageId);
  if (savedClockResult) {
    applySteeringMessages();
    return finishWithToolResult(loadConversationHistory());
  }

  const history = loadConversationHistory();
  const firstModelResponse = await callModel({ model, tools: toolDefinitions, input: history });
  if (firstModelResponse.kind !== "tool_request") return firstModelResponse;

  const { toolRequest } = firstModelResponse;
  logRunEvent("tool_requested", toolRequest.call_id);
  const userLocalTime = await getUserLocalTime();
  logRunEvent("tool_returned", toolRequest.call_id);

  const toolResult = {
    type: "function_call_output",
    call_id: toolRequest.call_id,
    output: userLocalTime
  };
  saveHistoryItems([...firstModelResponse.output, toolResult]);

  applySteeringMessages();

  return finishWithToolResult(loadConversationHistory());

  async function finishWithToolResult(input: unknown[]): Promise<ModelCallResult> {
    const result = await callModel({ model, tools: toolDefinitions, tool_choice: "none", input });
    if (result.kind === "tool_request") {
      return { kind: "failure", reason: "Unexpected second tool request." };
    }
    return result;
  }
}

async function processMessage(workItem: WorkItem) {
  const run_id = workItem.run_id ?? crypto.randomUUID();
  const userMessageId = workItem.user_message_id ?? transaction(() => {
    const id = saveMessage("user", workItem.content);
    markWorkItemRunning(workItem.id, id, run_id);
    logEvent(id, "run_started", JSON.stringify({ run_id }));
    return id;
  });

  if (workItem.user_message_id !== null) {
    logEvent(userMessageId, "run_resumed", JSON.stringify({ run_id }));
  }
  const result = await run(userMessageId, run_id);

  const lateMessages = transaction(() => {
    if (result.kind === "success") saveMessage("assistant", result.text);
    finishWorkItem(workItem.id, result.kind === "success" ? "completed" : "failed");
    return queue.queueLateSteeringMessages();
  });

  gateway.send(result);
  if (lateMessages) gateway.tooLateToSteer();
}

async function main() {
  await Promise.all([receiveMessages(), processQueue()]);
}

async function receiveMessages() {
  while (true) {
    const userInput = await gateway.receive();
    if (userInput === undefined) break;
    queue.enqueue(userInput);
  }
  inputClosed = true;
  wakeWorker?.();
}

async function processQueue() {
  const interrupted = database.prepare(
    "SELECT * FROM queue WHERE status = 'running' ORDER BY id LIMIT 1"
  ).get() as WorkItem | undefined;
  if (interrupted) await processMessage(interrupted);

  while (true) {
    const workItem = await queue.nextPending();
    if (!workItem) return;
    await processMessage(workItem);
  }
}

try {
  await main();
} finally {
  cli.close();
  database.close();
}
