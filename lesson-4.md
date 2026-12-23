# Lesson 4: What happens if Message B comes in while we’re still processing Message A?

Suppose I send these two messages one right after the other.

```text
you> What time is it?
you> What time will it be an hour after that?
```

In [Lesson 3](./lesson-3.mts), we wait for the entire run for Message A to finish before we call `gateway.receive()` again. Why should I have to wait for an answer before I can send Message B?

[What does Message B mean?](#what-does-message-b-mean) · [Using a queue](#using-a-queue) · [When to grab a message](#when-do-we-grab-from-the-queue) · [Two loops](#two-loops) · [Grabbing Message B](#what-does-it-mean-to-grab-message-b-from-the-queue) · [Transactions](#atomic-transactions) · [Crashes](#what-if-we-crash-while-message-b-is-running) · [Try it out](#try-it-out) · [Lesson’s code](#lessons-code)

## What does Message B mean?

In a simple chatbot, another message might simply be continuing an open-ended conversation. But if you've used a coding agent, you know how often the second user message can be simply correcting a typo or specifying an API you want the agent to use. Those are cases of supplementing a current task.

Or we might want to cancel the current task, or we might be adding a completely new task for the harness to do.

How do we know the difference?

### Implicit vs explicit tasks

Notice how we introduced the notion of a task.

If you've used a coding harness’s `/goal` feature or have noticed an agent automatically set a goal for itself, that is the explicit kind of goal. We define objectives ahead of time and make judgements about when the task is completed, supplemented or canceled.

Right now we are relying on LLMs' ability to implicitly organize a task. Later we’ll tackle explicitly-represented tasks.

### What are our options?

We could stop processing Message A and immediately start processing Message B. We could let Message B steer the current run. (We could include it in the next model call in that run.) We could process both messages in parallel. We could even reject Message B altogether.

For now, let’s make a simplification. Regardless of what Message B means, we’ll finish processing Message A before we start processing Message B.

## Using a queue

We’ll add a table called `queue` to our SQLite database. Each row in `queue` is a work item.

We now have three tables in the same database.

- `queue` — What work do we have to do?
- `conversation_history` — What messages, tool requests and results go into the next model call?
- `logs` — What happened while we were doing the work?

Suppose the model has asked us to check the clock for Message A. Let’s delay `getUserLocalTime()` for a few seconds. While we’re waiting, we receive Message B.

As soon as the gateway receives Message B, we save it as a *pending* work item. What do `queue` and `conversation_history` look like?

```text
queue
id   status    user_message_id   content
1    running   41                What time is it?
2    pending   NULL              What time will it be an hour after that?

conversation_history
id   item
41   {"role":"user","content":"What time is it?"}
```

Message B already has a work item id (`2`). Its `user_message_id` is still `NULL` because we haven’t added Message B to `conversation_history` yet.

(When we log `user_message_received`, we can already attach the work item id. Once we start processing Message B, we can attach both ids.)

Why haven’t we added Message B to conversation history?

Suppose Message B and Message C both arrive while we're processing Message A. When we load conversation history to respond to Message B, we’d be sending the model Message C as well!

### When do we grab from the queue?

We always grab the oldest pending work item. We check the queue at three points.

1. Whenever we finish handling a previous message.
2. Whenever a message comes in and we’re not busy.
3. Upon application start.

Suppose we wrote Message A to the queue, but crashed before we could process it. When the application restarts, we still want to process Message A, even if no new messages come in.

### Two loops

Here’s our `main()` function from Lesson 3.

```typescript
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
```

What happens at `await run(userMessageId)`? We can’t get back to `gateway.receive()` until the run finishes.

Let’s break this up into two loops. One loop receives and saves messages. Another processes them one at a time. (Here’s a simplified version.)

```typescript
async function main() {
  await Promise.all([receiveMessages(), processQueue()]);
}

async function receiveMessages() {
  while (true) {
    const userInput = await gateway.receive();
    queue.enqueue(userInput);
  }
}

async function processQueue() {
  while (true) {
    const workItem = await queue.nextPending();
    await processMessage(workItem);
  }
}
```

The two loops run concurrently. While `processQueue()` waits for Message A’s run to finish, `receiveMessages()` can receive and save Message B.

`queue.nextPending()` returns the oldest pending work item and leaves its row in `queue`. If there aren’t any pending work items, it waits for one.

## What does it mean to ‘grab Message B from the queue’?

1. Save Message B to `conversation_history` and mark its row in `queue` as *running*.
2. Load conversation history, including any tool requests and results, and send it to the model. (Message B is already in there.)
3. When the harness finishes its run for Message B, save the model’s final response to `conversation_history` and mark Message B’s row in `queue` as *completed* (or delete it).

(When the model asks us to check the clock for Message A, should we grab Message B? We’ve finished a model call, but we haven’t finished the *run*.)

We effectively have three legal states for a work item on the happy path.

- *pending* — Message B has a row in `queue` and no row in `conversation_history` yet.
- *running* — We’ve added Message B to `conversation_history` and we’re processing it.
- *completed* — We’ve saved both Message B and the model’s final response to `conversation_history`.

Now suppose the clock returns “3:12 PM”. We add the tool request and its result to `conversation_history` and make the second model call for Message A. The model replies “3:12 PM”.

We finish processing Message A and grab Message B. What does our database look like now?

```text
queue
id   status      user_message_id   content
1    completed   41                What time is it?
2    running     45                What time will it be an hour after that?

conversation_history
id   item
41   {"role":"user","content":"What time is it?"}
42   {"type":"function_call","name":"getUserLocalTime","arguments":"{}","call_id":"call_1"}
43   {"type":"function_call_output","call_id":"call_1","output":"3:12 PM"}
44   {"role":"assistant","content":"3:12 PM"}
45   {"role":"user","content":"What time will it be an hour after that?"}
```

Notice that `call_id` links the tool request in row `42` to its result in row `43`. The `user_message_id` on work item `2` points to Message B in row `45`.

Now what do we send to the model for Message B? `loadConversationHistory()` returns the five items above, in order. Message B is already in there.

## Atomic transactions

Suppose we crash after saving Message B to `conversation_history` but before we mark its row in `queue` as *running*. Upon restarting, we’d find Message B still pending and add it to `conversation_history` a second time.

Or suppose we crash after saving the model’s response to `conversation_history` but before we mark Message B’s row in `queue` as *completed*.

We use atomic database transactions in steps 1 and 3 to prevent a crash from putting our program into an ‘illegal state.’ Either both writes in a transaction take effect or neither does.

Here’s the happy path through `processMessage()` for a new work item. We can reuse the model and tool calls from [Lesson 3](./lesson-3.mts).

```typescript
async function processMessage(workItem: WorkItem) {
  const userMessageId = transaction(() => {
    const id = saveMessage("user", workItem.content);
    markWorkItemRunning(workItem.id, id);
    return id;
  });

  const result = await run(userMessageId);

  if (result.kind === "success") {
    transaction(() => {
      saveMessage("assistant", result.text);
      markWorkItemCompleted(workItem.id);
    });
  }

  gateway.send(result);
}
```

For Message B, the first transaction creates row `45` in `conversation_history` and saves that id as `user_message_id` on row `2` in `queue`. We finish the transaction before we call the model, so we can keep saving incoming messages while we wait.

(If the model call fails, we mark the work item as *failed*, show the error and move on to the next work item.)

Why not simply delete Message B’s row from `queue` in step one? Suppose we do that and then immediately crash. Upon app restart, how would we know that we still owe the user a response?

## What if we crash while Message B is ‘running’?

We restart the harness and find Message B marked as *running*. A variety of things could have happened.

1. We could have crashed before sending the request to the model provider.
2. We could have sent the request but crashed before we got the response.
3. We could have received the response but crashed before saving it.

We could try looking at our telemetry. Suppose our logs end after a `model_call_started` event.

For all we know, the model provider could have already processed our request and sent back a response that we never received.

Is it safe to start processing Message B all over again? Should we retry the model call? For a simple chatbot, I think we should.

On startup, we resume the *running* work item before we grab the oldest *pending* one. We already have the user message id, so we don’t add Message B to `conversation_history` a second time. And if we crash during the run for Message A after saving the clock reading, we can retry just the second model call.

But what if Message B was a request to purchase an airline ticket?

Recovery for long-running consequential tasks is a more complicated topic. We’ll tackle it in a later lesson.

## Try it out

In the [Lesson 3 CLI](./lesson-3.mts), ask “What time is it?” Watch for the two `model_call_started` events with the same `run_id`. When does the next `you>` prompt appear?

Now exit the Lesson 3 CLI. Save [`lesson-4.mts`](./lesson-4.mts) alongside your `.env` file and start the harness.

```sh
node --env-file=.env lesson-4.mts
```

Ask “What time is it?” As soon as you see `tool_requested`, send “What time will it be an hour after that?” We’ve delayed the clock tool by five seconds to give you time to send Message B.

Here’s an example. We’ve shortened the telemetry so you can see which run each model call belongs to.

```text
you> What time is it?
     model_call_started    run for Message A
     tool_requested        run for Message A
you> What time will it be an hour after that?
     tool_returned         run for Message A
     model_call_started    run for Message A
assistant> 3:12 PM
     model_call_started    run for Message B
assistant> 4:12 PM
```

Which of those three model calls should be the first to include Message B? What would change if we let Message B steer the current run?

## Lesson’s code

[`lesson-4.mts`](./lesson-4.mts)

This example assumes one CLI is using `lesson-4.sqlite3` at a time.
