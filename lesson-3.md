# Lesson 3: How does the model act in the world?

LLMs only output tokens. To act in the world, an LLM must use a *tool.*

A model can generate the new contents of a file. But how does a coding agent actually write those contents to disk? Or how does a travel agent like Soar check whether our flight is on time?

The model requests to use a *tool* and our harness executes the tool and hands back the result.

[Tools](#tools) · [Runs and telemetry](#runs-and-telemetry) · [Try it out](#try-it-out)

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

Suppose I ask, “Check the time, but just say ‘Done’.” If we only save my message and the model’s “Done”, how can the model tell me afterwards what time the clock showed?

Let’s save the model’s tool request and the tool result together in conversation history. Then we’ll send the result to the model in a second, separate model call. Here, `toolRequest` is the request above.

```typescript
const userLocalTime = getUserLocalTime(); // "3:12 PM"

const toolResult = {
  type: "function_call_output",
  call_id: toolRequest.call_id,
  output: userLocalTime
};

const toolExchange = [...firstModelResponse.output, toolResult];
saveToolExchange(userMessageId, toolExchange);

const secondModelCall = {
  model,
  tools: toolDefinitions,
  input: [...conversationHistory, ...toolExchange]
};
```

When we load conversation history again, we put the tool request and its result right after the user message that prompted them, before the assistant’s reply.

(We send the same `tools` list both times. Keeping the definitions and their order stable can help with prompt caching.)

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

Ask the harness in the CLI, “What time is it?” Compare the answer with your clock.

Can you find both model calls under the same `run_id`? Which two events share a `call_id`?

Ask the same question again. Did you get a new `run_id`?

Now try “Check the time, but just say ‘Done’.” Then ask “What time did the clock show? Don’t check again.”

Can the model answer without another `tool_requested` event?
