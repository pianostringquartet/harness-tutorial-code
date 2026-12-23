# Lesson 2: conversation history and telemetry

Goals:

* Have the harness ‘remember conversation history’
* Introduce basic telemetry for better debugging

Table of contents

- [Overview](#lesson-2-conversation-history-and-telemetry)
- [Conversation history](#have-the-harness-remember-conversation-history)
- [The conversation_history table](#the-conversation_history-table)
- [Save and load messages](#saving-and-loading-conversation-history)
- [Saving and sending](#a-distributed-systems-side-tour)
- [Prepare a model call](#sending-the-conversation-history-with-preparesinglemodelcall)
- [Try it out](#try-it-out)
- [Basic telemetry](#basic-telemetry-for-better-debugging)
- [Relate events by id](#telemetry-101-relating-events-by-id)
- [The logs table](#the-logs-table)
- [Return the message id](#returning-the-message-id-from-savemessage)
- [Record an event](#recording-a-telemetry-event-with-logevent)
- [Log responses and failures](#logging-responses-and-failures-in-handlemodelcallresult)
- [The harness loop](#putting-it-all-together)
- [Lesson’s code](#lessons-code)
- [Next lesson preview](#next-lesson-preview)

How it’s done:

* save user messages and model responses to conversation history and send that history in the model call
* record events that occur while processing each user message, including any failures

## Have the harness remember conversation history

Remember this exchange?

```text
you> My favorite number is 847.
assistant> Got it!
you> What's my favorite number?
```

Our current harness does not include earlier messages in our model call. Let’s fix our harness’s amnesia.

### The conversation_history table

Let’s add a local SQLite database with a table called `conversation_history`. Each row is a user message or an assistant message. For now, we’ll assume a single conversation.

### Saving and loading conversation history

The harness loop saves the user’s message, then loads the conversation history. Notice that the latest message is already in there. We only save an assistant message if the call succeeds.

```typescript
// A message in our harness could either be from the user or the model (‘assistant’).
type Message = {
  role: "user" | "assistant";
  content: string;
};

// Save a message to conversation_history.
function saveMessage(
  role: Message["role"],
  content: string
) {
  database.prepare(
    "INSERT INTO conversation_history (role, content) VALUES (?, ?)"
  ).run(role, content);
}

// Retrieve our conversation history
function loadConversationHistory(): Message[] {
  return database.prepare(
    "SELECT role, content FROM conversation_history ORDER BY id"
  ).all() as Message[];
}

// The main loop saves and loads conversation history.
async function main() {
  while (true) {
    const userInput = await gateway.receive();

    saveMessage("user", userInput);

    const history = loadConversationHistory();

    const modelCall = prepareSingleModelCall(model, history);

    const pendingResponse = makeModelCall(modelCall, apiKey);

    const result = await handleModelCallResult(pendingResponse);

    if (result.kind === "success") {
      saveMessage("assistant", result.text);
    }

    gateway.send(result);
  }
}
```

### A distributed systems side-tour

```typescript
if (result.kind === "success") {
  saveMessage("assistant", result.text);
}

gateway.send(result);
```

Do you see a subtle problem here?

What happens if we write the model’s response to the database but then crash before the gateway actually sends the message?

This is a classic distributed systems problem. We want to both save the message and send it. Whichever we do first, the harness could crash before it does the other.

We will revisit this later!

### Sending the conversation history with `prepareSingleModelCall`

Previously, the input to our model call was a single string (a single message). Now, it’s an array of messages in chronological order.

```typescript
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
```

Here’s what the second model call looks like.

```json
{
  "model": "gpt-6-luna",
  "input": [
    {
      "role": "user",
      "content": "My favorite number is 847."
    },
    {
      "role": "assistant",
      "content": "Got it!"
    },
    {
      "role": "user",
      "content": "What's my favorite number?"
    }
  ]
}
```

### Try it out

Save [`lesson-2.mts`](./lesson-2.mts) alongside the `.env` file from Lesson 1. Start the harness from that directory.

```sh
node --env-file=.env lesson-2.mts
```

Try the exchange from Lesson 1.

```text
you> My favorite number is 847.
assistant> Got it!
```

Now exit the harness (`Ctrl+C`) and start it again from the same directory. Our messages are saved in `lesson-2.sqlite3`.

```text
you> What's my favorite number?
assistant> Your favorite number is 847.
```

Our harness remembers!

If you want to see how the input length of the model call is growing, temporarily add this line at the start of `makeModelCall`.

```typescript
console.log(modelCall.input);
```

## Basic telemetry for better debugging

Suppose a user complains that they sent our harness a message and never received a response.

Suppose we look at our conversation history:

```text
10:01:02  user       Hello!
10:01:04  assistant  Hi there!
10:01:15  user       What's the capital of France?
```

We actually don’t know what went wrong.

1. Did the harness crash before the model call?
2. Did the model provider return an HTTP error?
3. Did we receive an HTTP 200 but fail to parse the response body?

Even the most basic harness is a distributed system. ‘Telemetry’ lets us record what we observe as our system runs.

Suppose we had logged:

```text
10:01:15  user_message_received
10:01:15  model_call_started
10:01:18  model_response_received   HTTP 200
10:01:18  response_parsing_failed  Invalid JSON
```

Now we know where the failure occurred. Our harness received an HTTP 200, but couldn’t parse the response body as JSON.

### Telemetry 101: relating events by id

One way to collect telemetry is to log a system’s *events*.

For each event, we at least want to know

* what happened?
* when did it happen?
* which user message were we processing?

Right now, each model call starts with a user message. A failed request is always the failure of a request made in response to a specific message. The same goes for a failure to parse JSON.

So, we’ll give each message a unique id and attach the user message id to every event we record while processing that message.

Where do we get this id? Let’s use the id of the row we just inserted into `conversation_history`.

Suppose we have these rows in `conversation_history`.

```text
id   role        content
1    user        Hello!
2    assistant   Hi there!
3    user        What's the capital of France?
4    user        What's the capital of France?
5    assistant   Paris.
```

(Every message sent by the user gets its own unique id, even if it’s a “duplicate” message.)

Then our telemetry logs could be:

```text
10:01:15  user_message_received     user_message_id=3
10:01:15  model_call_started        user_message_id=3
10:01:18  model_response_received   user_message_id=3   HTTP 200
10:01:18  response_parsing_failed   user_message_id=3   Invalid JSON

10:01:21  user_message_received     user_message_id=4
10:01:21  model_call_started        user_message_id=4
10:01:23  model_response_received   user_message_id=4   HTTP 200
10:01:23  model_call_succeeded      user_message_id=4
```

See how multiple events share the same user message id? This is called *correlation*. We can retrieve all the events for message 3 and see why the first request failed, even though the second question was identical.

### The logs table

Let’s add a separate `logs` table to the same database. We can refer back to the user’s message by id without copying its text into the logs.

### Returning the message id from `saveMessage`

Could we assign an id before saving the message? Yes. That would let us refer to it even if the insert failed. For simplicity, we’ll start logging after the insert succeeds and return the id SQLite gave the message.

```typescript
function saveMessage(
  role: Message["role"],
  content: string
): number {
  const result = database.prepare(
    "INSERT INTO conversation_history (role, content) VALUES (?, ?)"
  ).run(role, content);

  return Number(result.lastInsertRowid);
}
```

### Recording a telemetry event with `logEvent`

```typescript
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
```

### Logging responses and failures in `handleModelCallResult`

```typescript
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
```

### Putting it all together

```typescript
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
```

To see what happened to message 3 in our example, we can run this query in `lesson-2.sqlite3`. Try it with the id of a user message from your own `conversation_history` table.

```sql
SELECT timestamp, event, details
FROM logs
WHERE user_message_id = 3
ORDER BY id;
```

## Lesson’s code

[`lesson-2.mts`](./lesson-2.mts) · [Read this lesson on the website](https://chrisclampitt.work/ai-harness-from-first-principles/lesson-2/)

## Next lesson preview

So far we've built a chatbot sufficient for a short conversation.

But how do we move beyond chat? How does our harness take action in the world?
