# Lesson 5: Can I change my mind while the agent is working?

Suppose I ask our agent what time it is. While we’re waiting for the clock, I send a second message.

```text
you> What time is it?
you> Actually, give me the time in 24-hour format.
assistant> 3:12 PM
assistant> 15:12
```

That’s what I’d expect from our [Lesson 4 harness](./lesson-4.mts). We finish processing Message A before we start processing Message B.

But why give me the first answer at all?

[When should the model see Message B?](#when-should-the-model-see-message-b) · [Queue or steer?](#queue-or-steer) · [The second model call](#the-second-model-call) · [Wait, what’s a run again?](#wait-whats-a-run-again) · [What if we crash?](#what-if-we-crash) · [What if we’re too late?](#what-if-were-too-late) · [Try it out](#try-it-out) · [Lesson’s code](#lessons-code)

## When should the model see Message B?

How many model calls does it take to answer “What time is it?”

Two.

1. We send the model our conversation history, including Message A, and descriptions of our tools. The model asks us to run `getUserLocalTime`.

   Between the two model calls, our harness runs `getUserLocalTime()` and saves the tool request and its result in conversation history.

2. We send the model the updated conversation history and the same tool descriptions. This time the model replies, “3:12 PM.”

We’ve already sent off the first request. We can’t change it. But we haven’t made the second model call yet. Why don’t we give the model Message B along with the clock reading?

We’ll call this *steering* the current run.

## Queue or steer?

How does the harness know whether I want to queue Message B or steer the current run?

Why not let me decide?

Suppose I’m texting our agent via SMS. I just hit Send. We might decide to queue every text that comes in while the agent is working.

In the Codex app, I can choose whether to queue Message B or steer the current run. It’s up to the interface to give me that choice and pass it along to the harness.

```text
you> What time is it?
you> /steer Actually, give me the time in 24-hour format.
```

In our CLI, we’ll use `/steer`. If I leave it off, we’ll queue the message as usual.

Here’s what `gateway.receive()` returns for Message B.

```json
{
  "mode": "steer",
  "content": "Actually, give me the time in 24-hour format."
}
```

Do we still save Message B in the queue? Yes. We’re still waiting for the clock!

Let’s save the `mode` along with the message.

```text
queue
id   status    mode    content
1    running   queue   What time is it?
2    pending   steer   Actually, give me the time in 24-hour format.
```

Which run are we steering? We only have one run going at a time.

## The second model call

`queue.nextPending()` skips messages with `mode` set to `"steer"`. So who grabs Message B?

The run for Message A does. Right after we save the tool request and its result, we check for steering messages. Here’s the change to `run()`.

```typescript
saveHistoryItems([...firstModelResponse.output, toolResult]);

applySteeringMessages();

return finishWithToolResult(loadConversationHistory());
```

What does it mean to apply a steering message?

We grab *all* the pending messages with `mode` set to `"steer"` in the order we received them. We add each one to `conversation_history` and mark its queue row as *incorporated* in the same transaction. We don’t owe Message B a separate run.

Here’s `applySteeringMessages()` inside `run()`.

```typescript
function applySteeringMessages() {
  transaction(() => {
    for (const message of queue.pendingSteeringMessages()) {
      const id = saveMessage("user", message.content);
      queue.markIncorporated(message.id, id);
      logEvent(id, "steering_applied", JSON.stringify({ run_id }));
    }
  });
}
```

Suppose the clock returns “3:12 PM”. What goes into the second model call? We can use `loadConversationHistory()` just as we did in Lesson 4. Here’s what’s in the table, abbreviated.

```text
conversation_history
id   item
41   {"role":"user","content":"What time is it?"}
42   {"type":"function_call","name":"getUserLocalTime","arguments":"{}","call_id":"call_1"}
43   {"type":"function_call_output","call_id":"call_1","output":"3:12 PM"}
44   {"role":"user","content":"Actually, give me the time in 24-hour format."}
```

Compare row `44` with [row `44` in Lesson 4](./lesson-4.md#what-does-it-mean-to-grab-message-b-from-the-queue). In Lesson 4 we’d already saved the assistant’s answer there. Here the model gets to see Message B before it answers Message A.

## Wait, what’s a run again?

In [Lesson 3](./lesson-3.md#runs-and-telemetry) we wrote, “Let’s call the work we do in response to one user message a *run*.”

But we’ve just received two user messages. How many runs was that?

One. A user message can *initiate* a run. It can also *supplement* an existing run.

What does that change about our telemetry?

Message A and Message B each have their own `user_message_id` (`41` and `44`). When we log `steering_applied` for Message B, we use the same `run_id` we created for Message A.

Does `steering_applied` mean the model has seen Message B? All we know is that we’ve saved it to conversation history. We could still crash before we make the second model call.

## What if we crash?

Suppose I send one more steering message while we’re waiting for the clock.

```text
you> /steer Just the time, please. No explanation.
```

Let’s call this Message C. We save the clock reading in row `43` and start applying Message B and Message C.

1. *We crash halfway through the transaction.* We’ve added Message B to conversation history but haven’t gotten to Message C yet. SQLite rolls back the whole transaction. Both messages are still pending. When we restart, we add them both, in order.
2. *We crash after the transaction commits but before we make the second model call.* Message B and Message C are already in rows `44` and `45`. When we reload conversation history, both messages are in the model input. We don’t append them again.
3. *We crash after sending the request but before saving the response.* Did the model provider process it? We don’t know. As in [Lesson 4](./lesson-4.md#what-if-we-crash-while-message-b-is-running), we’ll retry the call. The provider might process the request twice.

How do we know to resume at the *second* model call? In Lesson 4 we looked at the last row to see if we’d already checked the clock. Now the last row might be Message C! Since we process one work item at a time, we can look for the clock result anywhere after Message A’s row.

## What if we’re too late?

Suppose I send Message B as a steering message but the harness has already completed its run for Message A. We’ve already gotten the model’s response with the time. There’s no active run to steer, so we’ll queue Message B.

Or suppose I send Message B just *before* the run finishes. We’ve already made the last model call. We just haven’t gotten the response yet.

In that case, when the run finishes, we’ll treat any pending steering messages as queued messages.

But what if there are already other messages in the queue? Do the steering messages skip to the front?

I think they should. Suppose I’d already queued “What time will it be an hour after that?” before I sent Message B. If we answer that question first, the model has now given me two times, 3:12 PM and 4:12 PM.

Now we send it Message B.

> Actually, give me the time in 24-hour format.

Which time is it going to give me? 15:12 or 16:12?

Let’s flip the `mode` flag on the pending steering messages from `"steer"` to `"queue_next"`. (We’ll update those rows in the same transaction that marks Message A as *completed* or *failed*.)

If there’s no active run when Message B comes in, we’ll save it as `"queue_next"` to begin with.

`queue.nextPending()` grabs the `"queue_next"` messages first, in the order we received them. Then we go back to the other queued messages.

And let’s tell the user, “Too late to steer. I’ve moved your message to the front of the queue.”

## Try it out

In the [Lesson 4 CLI](./lesson-4.mts), ask “What time is it?” As soon as you see `tool_requested`, send “Actually, give me the time in 24-hour format.” How many different `run_id` values do you see?

Now exit the Lesson 4 CLI. Save [`lesson-5.mts`](./lesson-5.mts) alongside your `.env` file and start the harness.

```sh
node --env-file=.env lesson-5.mts
```

Try the same thing in the Lesson 5 CLI with `/steer`. We still have five seconds while we wait for the clock. Here’s an example with the telemetry shortened.

```text
you> What time is it?
     model_call_started    run 1
     tool_requested        run 1
you> /steer Actually, give me the time in 24-hour format.
     tool_returned         run 1
     steering_applied      run 1
     model_call_started    run 1
assistant> 15:12
```

Two user messages. Two model calls. One run.

Try it once more. This time wait for the second `model_call_started` before you send Message B. Which run gets Message B?

## Lesson’s code

[`lesson-5.mts`](./lesson-5.mts)

This example assumes one CLI is using `lesson-5.sqlite3` at a time.
