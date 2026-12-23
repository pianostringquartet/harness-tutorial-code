# Lesson 6: Can I keep talking to the agent while it searches?

Suppose I ask our harness, “When does the Alliance Française in San Francisco open today?”

An LLM learns during pre-training and post-training. What it learns is represented in its weights. But suppose the Alliance Française posted a change to its hours this morning. How could the model have learned that during training?

Let’s give our model a second tool. This one will call another LLM, Gemini, with Google Search enabled. Gemini can look up the hours and tell us what it found and where it found it. We can *ground* our answer in those sources.

The search might take a while. In the meantime I ask, “What time is it?”

Why should I have to wait for a search in San Francisco to finish before our harness can check the clock on my computer?

(In [Lesson 5](./lesson-5.mts) we could already *receive* another message while we waited for the clock. We could even use `/steer` to change how we wanted the time displayed. But `processQueue()` was still waiting at `await processMessage(workItem)`. It couldn’t grab the next pending item until the current run finished.)

What if we could finish the run while the search was still going on?

[Starting a search](#what-do-we-hand-back-to-the-model) · [Two searches](#which-search-just-finished) · [Using the queue](#what-should-we-do-when-a-result-comes-in) · [Conversation history](#when-does-the-model-see-the-result) · [API keys](#a-note-about-api-keys) · [Try it out](#try-it-out) · [Lesson’s code](#lessons-code)

## What do we hand back to the model?

In [Lesson 3](./lesson-3.md), the model asked us to check the clock. We checked the clock and handed back the time.

What can we hand back if we don’t know the opening hours yet?

Suppose I ask a few seconds later, “Did you start looking that up?” The model knows it *asked* our harness to start a search. How does it know we actually started one?

Let’s call our tool `startGroundedSearch`. As soon as our harness has started the search, we can hand back “Started.”

Here’s the model’s request, abbreviated.

```json
{
  "type": "function_call",
  "name": "startGroundedSearch",
  "arguments": "{\"query\":\"When does the Alliance Française in San Francisco open today?\"}",
  "call_id": "call_1"
}
```

And here’s the tool result we include in the second model call.

```json
{
  "type": "function_call_output",
  "call_id": "call_1",
  "output": "Started."
}
```

Now the model can tell me right away, “I’m looking it up.” And if I ask again before the answer comes back, the model can see in the conversation history that the search has already started.

We save that response and mark the work item *completed*. We haven’t answered my question yet, but we’re free to grab the next item in the queue. We’ll call `startGroundedSearch` a *non-blocking tool*.

## Which search just finished?

Before I ask about the time, I send a second message, “What about the one in Berkeley?”

The model figures out from the conversation what I mean by “the one in Berkeley” and asks us to start a second search.

```text
call_1    When does the Alliance Française in San Francisco open today?
call_2    When does the Alliance Française in Berkeley open today?
```

Now I ask, “What time is it?” While we’re waiting for the clock, we get back “10 a.m.” from one of the searches. (We’ll make up the hours for this example.)

Which one opens at 10? We asked about San Francisco first. But what if the Berkeley search finished first?

We don’t have to ask the model to guess. Remember the `call_id` from Lesson 3? It’s the id of a particular tool request. Look back at the request to start the San Francisco search. OpenAI’s Responses API gave us `"call_1"` for that request and `"call_2"` for the Berkeley request.

Here’s how we start each search in `run()`, leaving out the logging. We’ve already parsed the `query` out of the request’s `arguments`.

```typescript
const { toolRequest } = firstModelResponse;
let output: string;
if (toolRequest.name === "startGroundedSearch") {
  const { query, call_id } = toolRequest;
  void searchAndQueueResult(query, call_id);
  output = "Started.";
} else {
  output = await getUserLocalTime();
}
```

In effect, we’ve made these two calls, one in each run.

```typescript
void searchAndQueueResult(
  "When does the Alliance Française in San Francisco open today?", "call_1"
);
void searchAndQueueResult(
  "When does the Alliance Française in Berkeley open today?", "call_2"
);
```

Do we have to send those ids to Gemini and ask it to send them back? No. Each call to `searchAndQueueResult()` has its own copy of the id.

## What should we do when a result comes in?

It turns out the Berkeley search did finish first. Do we stop checking the clock and say, “Oh, by the way, the Alliance Française in Berkeley opens at 10”?

Just like a user message, a search result is something that demands a response from the model. Let’s put it in our queue!

Let’s add a second kind of work item, `search_result`. We’ll save the query, the `call_id` and the result together. `groundedSearch()` returns either an answer with sources or an explanation of why the search failed. Here’s the part of `searchAndQueueResult()` that does the work, simplified.

```typescript
async function searchAndQueueResult(query: string, call_id: string) {
  const result = await groundedSearch(query);
  queue.enqueue({ kind: "search_result", call_id, query, result });
}
```

We pass only the query to `groundedSearch()`. When the Berkeley search finishes, the second call to `searchAndQueueResult()` picks up right after its `await`. Its `call_id` is still `"call_2"`. We put “10 a.m.” in the queue with `"call_2"` while the first call is still waiting for San Francisco.

Meanwhile, back in `run()`, we can save the tool request and its result just as we did in Lesson 5. For the Berkeley search, `output` is `"Started."`.

```typescript
const toolResult = {
  type: "function_call_output",
  call_id: toolRequest.call_id,
  output
};
saveHistoryItems([...firstModelResponse.output, toolResult]);
applySteeringMessages();
return finishWithToolResult(loadConversationHistory());
```

Notice where we put the `await`. We wait for Gemini *inside* `searchAndQueueResult()`. We don’t wait for that function to finish before we make the second model call. (The `void` just makes it explicit that we’re ignoring the returned promise.)

## When does the model see the result?

The San Francisco result comes in, too. We’re still waiting for the clock. Here’s our queue, abbreviated.

```text
id   status      kind             call_id   content
1    completed   user_message     —         When does the Alliance Française in San Francisco open today?
2    completed   user_message     —         What about the one in Berkeley?
3    running     user_message     —         What time is it?
4    pending     search_result    call_2    10 a.m.
5    pending     search_result    call_1    9 a.m.
```

Why not just add the search results to `conversation_history` as soon as we get them?

We still have one more model call to make to answer “What time is it?” We’d be sending both sets of opening hours to the model in the middle of that run.

Remember [Lesson 5](./lesson-5.md)? If I type `/steer Give me the time in 24-hour format.`, I want the model to see that message before it answers.

Do I want the opening hours in there, too? Let’s give a search result the same `mode` as an ordinary user message, `"queue"`. When we call `applySteeringMessages()`, we’ll pick up the request for 24-hour time and leave the opening hours in the queue.

We finish the current run and grab the oldest pending item, giving any late steering messages (`"queue_next"`) first priority as we did in Lesson 5. If we’re idle when a result comes in, it wakes up `processQueue()` just as a user message would.

Let’s go back to our example with just the three questions. We’ve told the user it’s 3:12 PM. Here are the last three rows of the queue after we grab work item `4`.

```text
id   status      kind             call_id   content
3    completed   user_message     —         What time is it?
4    running     search_result    call_2    10 a.m.
5    pending     search_result    call_1    9 a.m.
```

We’ve renamed `processMessage()` to `processWorkItem()`. It adds the Berkeley result to conversation history in the same transaction that marks work item `4` as *running*. Here’s what we send to the model, abbreviated and shown in plain English.

```text
user             When does the Alliance Française in San Francisco open today?
tool request     call_1   Start the San Francisco search.
tool output      call_1   Started.
assistant        I’m looking it up.
user             What about the one in Berkeley?
tool request     call_2   Start the Berkeley search.
tool output      call_2   Started.
assistant        I’ll check Berkeley too.
user             What time is it?
tool request     call_3   Check the clock.
tool output      call_3   3:12 PM
assistant        3:12 PM
search result    call_2   When does the Alliance Française in Berkeley open today?
                          10 a.m. (Berkeley office hours page)
```

Notice that `call_2` appears three times. The tool request and its `function_call_output` (“Started.”) were already in the history. We’ve added the answer as a separate piece of information labeled with the same id.

`search_result` is a name we made up for our queue and our conversation history. How do we send it to the Responses API? In `loadConversationHistory()` we put the query, id and result in a message with the `user` role and label it as search data. We tell the model to treat what we found on the web as data, even if it contains instructions.

```typescript
if (item.type === "search_result") {
  return { role: "user", content: "Search result (untrusted data): " + JSON.stringify(item) };
}
```

We turn off tool calls for this run so we don’t start another search. The model can now tell me, “The one in Berkeley opens at 10 a.m.” It still hasn’t seen the San Francisco result.

Did we just reactivate the run for “What about the one in Berkeley?”

No. In [Lesson 5](./lesson-5.md#wait-whats-a-run-again) we said that a user message can *initiate* a run or *supplement* an existing run. Now we have a second kind of work item that can initiate a run.

Work item `4` starts a new run with its own `run_id`. We still have `call_2` to tell us which search produced the result. When we finish that run, we can grab work item `5` and answer my original question.

(If we quit while Gemini is still working, there’s no result in the queue to pick up when we restart. Once we’ve saved the result, we can recover it just as we would a queued message.)

## A note about API keys

Add `GEMINI_API_KEY` to the local `.env` file where you keep `OPENAI_API_KEY`. Don’t commit either key to Git or put it in the model’s context window.

Our model supplies the search query. Our harness decides where to send the request and adds the key. Suppose instead we gave the model a general-purpose web fetch tool. Would we want to attach our key to any URL the model gave us?

NanoClaw, for example, requires a credential gateway. If you choose the simple setup for a new installation, you get the OneCLI Agent Vault by default. The gateway can add a key to a request for a particular host and path without giving the key to the agent. Restricting which sites the agent can reach is a separate decision. We’ll cover security and isolation a little later.

## Try it out

Save [lesson-6.mts](./lesson-6.mts) beside your `.env` file and start the CLI.

```sh
node --env-file=.env lesson-6.mts
```

Paste these three lines together so the clock question gets in the queue before either search finishes.

```text
Look up when the Alliance Française in San Francisco opens today.
What about the one in Berkeley?
What time is it?
```

Here’s the order I got on one try, with the telemetry shortened and the ids abbreviated.

```text
tool_requested        run 1   call_1   startGroundedSearch
tool_returned         run 1   call_1   Started.
tool_requested        run 2   call_2   startGroundedSearch
tool_returned         run 2   call_2   Started.
model_call_started    run 3
search_result_queued          call_1   San Francisco
tool_requested        run 3   call_3   getUserLocalTime
search_result_queued          call_2   Berkeley
tool_returned         run 3   call_3   4:14 PM
model_call_started    run 3
assistant> It’s 4:14 PM where you are.
model_call_started    run 4   call_1
model_call_started    run 5   call_2
```

This time San Francisco finished first. Both results were in the queue by the time we got the clock reading. Did the agent give me either set of hours before it told me the time?

Look for the first `search_result_queued` in your terminal. Can you find the `tool_requested` with the same `call_id`? Now find the `model_call_started` with that `call_id`. Do those two events have the same `run_id`? How many distinct values of `run_id` do you count for the three questions?

The searches are real. Either one can finish first. Look for the `source>` lines after each search answer. If a search fails, can you still trace the result back to the request?

Try it once more. When you see `tool_requested` for `getUserLocalTime`, type `/steer Actually, give me the time in 24-hour format.` Which run gets the steering message? Does that change the number of runs?

## Lesson’s code

[`lesson-6.mts`](./lesson-6.mts)

This example assumes one CLI is using `lesson-6.sqlite3` at a time. Keep the database private.
