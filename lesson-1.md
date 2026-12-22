# Lesson 1: responding to a user message

We’ll build a harness completely from scratch: no AI SDK, no Eve, no Hermes etc.

Goal: Send a user message to an LLM and get back a response.

**Table of contents**

- [Overview](#lesson-1-responding-to-a-user-message)
- [Set up the CLI](#setup-a-simple-cli-and-access-to-a-model)
- [Models and context](#models-are-stateless-functions-the-context-window-is-their-only-input)
- [Receive a message](#receive-user-message-from-the-interface-gatewayreceive)
- [Prepare a model call](#prepare-a-model-call-preparesinglemodelcall)
- [Make the model call](#make-the-model-call-makemodelcall)
- [Handle the result](#handling-a-model-call-result-handlemodelcallresult)
- [Send the result](#send-result-to-the-interface-gatewaysend)
- [The harness loop](#putting-it-all-together-the-basic-harness-loop)
- [Try it out](#try-it-out)
- [Lesson’s code](#lessons-code)
- [Next lesson preview](#next-lesson-preview)

How it’s done:

* receive a user message from the interface
* prep a single model call
* make the model call
* handle the model call result
* send a result (model’s response, or failure) to the interface

At the end we’ll have a basic harness:

```text
              User
               ↕
          Interface (CLI)
               ↕
┌─────────────────────────────┐
│           Gateway           │
│       receive / send        │
│              ↕              │
│        Harness loop         │
└─────────────────────────────┘
               ↕
           Model API
```

## Setup a simple CLI and access to a model

The core loop of a harness is independent of its interface. For now, we’ll use a simple CLI. Later, we can add SMS, an app or Slack.

Get access to a model: an API key from model provider (I’ll use OpenAI) or even a local model.

## Models are stateless functions; the context window is their only input

Models are stateless, non-deterministic functions. Their weights do not update as we interact with them.

The context window is our only input to the model. The context window is just a bunch of text. Even the ‘assistant’ and ‘user’ dialogue pattern has been fine-tuned into models during post-training.

Note that model providers like OpenAI or Anthropic already prepend their own ‘system prompts.’

## Receive user message from the interface: `gateway.receive`

The gateway is how a message enters into or exits out of our harness.

Later, when a message could come from Slack, SMS, our own app, etc. the gateway will also need to normalize messages.

```typescript
const gateway = {
  async receive(): Promise<string> {
    return cli.question("you> ");
  }
};
```

## Prepare a model call: `prepareSingleModelCall`

For now, we just need to provide the model with a single user input. OpenAI’s Responses API accepts the input as text:

```typescript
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
```

## Make the model call: `makeModelCall`

Simplified model call:

```typescript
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
```

Simplified example request body, when the user sends “Hello!”:

```json
{
  "model": "gpt-6-luna",
  "input": "Hello!"
}
```

## Handling a model call result: `handleModelCallResult`

Note that the model can return not just a message but also reasoning, etc.
For now, we only focus on the returned message.

Example response from OpenAI’s Responses API

```json
{
  "status": "completed",
  "output": [
    {
      "type": "message",
      "role": "assistant",
      "content": [
        {
          "type": "output_text",
          "text": "Hello! How can I help you?"
        }
      ]
    }
  ]
}
```

Also be sure to handle any failures. Harnesses are fundamentally distributed systems: we might not have internet access, the response could be malformed, etc.

```typescript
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

function parseOpenAIResponse(
  body: unknown
): ModelCallResult {
 // not shown (coding agent can write this for you)
}
```

## Send result to the interface: `gateway.send`

Let’s extend our `gateway`:

```typescript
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
```

## Putting it all together (the basic harness loop)

Our harness so far is thus:

```typescript
async function main() {
  while (true) {
    const userInput = await gateway.receive();

    const modelCall = prepareSingleModelCall(model, userInput);

    const pendingResponse = makeModelCall(modelCall, apiKey);

    const result = await handleModelCallResult(pendingResponse);

    gateway.send(result);
  }
}
```

## Try it out

```sh
node --env-file=.env lesson-1.mts
```

```text
you> Hello!
assistant> Hello! How can I help you?
```

## Lesson’s code

[`lesson-1.mts`](./lesson-1.mts) · [View on GitHub](https://github.com/pianostringquartet/harness-tutorial-code/blob/fe5cd2715826404b21636f1237453ddcb79361d7/lesson-1.mts)

## Next lesson preview

```text
you> My favorite number is 847.
assistant> Got it!
you> What's my favorite number?
```

The model won’t know! We’ll fix that.
