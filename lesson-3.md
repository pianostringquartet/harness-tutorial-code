# Lesson 3: How does the model act in the world?

LLMs only output tokens. To act in the world, an LLM must use a *tool.*

A model can generate the new contents of a file. But how does a coding agent actually write those contents to disk? Or how does a travel agent like Soar check whether our flight is on time?

The model requests to use a *tool* and our harness executes the tool and hands back the result.

[Tools](#tools) · [Conversation history](#saving-the-tool-request-and-result) · [Runs and telemetry](#runs-and-telemetry) · [Try it out](#try-it-out)

## Tools

Think of a tool as a function. It could be a Python script, a JavaScript function, a subprogram, another LLM, etc.

Suppose I ask our harness, “What time is it?” Let’s give the model a simple tool to check the clock on my computer, `getUserLocalTime`.

(We could also just include the current time in every model call.)

We have to tell the model what tools are available to it. Let’s add `tools` to the [model call from Lesson 2](./lesson-2.mts).

```typescript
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

const conversationHistory = loadConversationHistory();
const firstModelCall = {
  model,
  tools: toolDefinitions,
  input: conversationHistory
};
```

So far, we’ve only described the function. If the model decides to use it, its response will include a tool request like this one (abbreviated).

```json
{
  "type": "function_call",
  "name": "getUserLocalTime",
  "arguments": "{}",
  "call_id": "call_1"
}
```

(`call_id` is the field name used by OpenAI’s Responses API. It links a tool request to its result.)

We’ll update `handleModelCallResult` to look for tool requests as well as assistant messages.

It’s the responsibility of our harness to actually call the tool.

## Saving the tool request and result

Suppose I ask, “Check the time, but just say ‘Done’.” If we only save my message and the model’s “Done”, how can the model tell me afterwards what time the clock showed?

In Lesson 2, each row in `conversation_history` was a user or assistant message. Let’s give the tool request and its result a row each, too.

A message has a `role` and `content`. A tool request has a `name` and `arguments`. A tool result has an `output`. How do we store all three in the same table?

Let’s save each item as JSON in a column called `item`.

Here, `toolRequest` is the request above. We save the model’s output and our tool result together, then load the history for the second model call.

```typescript
const userLocalTime = getUserLocalTime(); // "3:12 PM"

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
```

Here’s what’s in `conversation_history` after we save the model’s final response.

```text
id   item
1    {"role":"user","content":"Check the time, but just say ‘Done’."}
2    {"type":"function_call","name":"getUserLocalTime","arguments":"{}","call_id":"call_1"}
3    {"type":"function_call_output","call_id":"call_1","output":"3:12 PM"}
4    {"role":"assistant","content":"Done"}
```

Notice that the second model call included rows 1 through 3. If I ask what time the clock showed, the answer is still there in row 3.

(We send the same `tools` list both times. Keeping the definitions and their order stable can help with prompt caching. `tool_choice: "none"` keeps the model from asking for another tool on the second call.)

## Runs and telemetry

Notice that we’ve called the model twice without receiving another user message. Let’s call the work we do in response to one user message a *run*.

We already have a `user_message_id` for the message and a `call_id` for each tool request. Let’s give each run its own `run_id`.

We’ll log the `run_id` and, for tool events, the `call_id` in the `details` field from Lesson 2.

(`crypto` is built into our JavaScript runtime. We call `crypto.randomUUID()` once at the start of each run to generate a random id.)

```typescript
const run_id = crypto.randomUUID();

function logRunEvent(event: string, call_id?: string) {
  const details = JSON.stringify({ run_id, call_id });
  logEvent(userMessageId, event, details);
}
```

Here are a few of the logging calls from that run, in order.

```typescript
logRunEvent("model_call_started");
logRunEvent("tool_requested", toolRequest.call_id);
logRunEvent("tool_returned", toolRequest.call_id);
logRunEvent("model_call_started");
```

All four events share a `run_id`. The two events for the clock also share a `call_id`.

## Try it out

Save [`lesson-3.mts`](./lesson-3.mts) alongside your `.env` file. Start the harness with `node --env-file=.env lesson-3.mts`.

Ask the harness in the CLI, “What time is it?” Compare the answer with your clock.

Can you find both model calls under the same `run_id`? Which two events share a `call_id`?

Ask the same question again. Did you get a new `run_id`?

Now try “Check the time, but just say ‘Done’.” Restart the harness in the same directory so it loads the history from `lesson-3.sqlite3`. Then ask “What time did the clock show? Don’t check again.”

Can the model answer without another `tool_requested` event?
