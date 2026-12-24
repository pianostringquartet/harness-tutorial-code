# Harness Tutorial Code

Build an agent harness from scratch, beginning with a single model API call.

## [Lesson 1 · Responding to a user message](https://chrisclampitt.work/ai-harness-from-first-principles/)

Download [lesson-1.mts](lesson-1.mts) and create a local `.env` file beside it.
Set `OPENAI_API_KEY` to your own API key in that file. Keep it private.

Run the lesson from that directory with a recent version of Node.js that supports TypeScript.

```sh
node --env-file=.env lesson-1.mts
```

Type a message at the `you>` prompt. Each request includes only the message you just typed. Press Ctrl+C to exit.

## [Lesson 2 · Conversation history and telemetry](https://chrisclampitt.work/ai-harness-from-first-principles/lesson-2/)

Save [lesson-2.mts](lesson-2.mts) beside your `.env` file. Run it from that directory.

```sh
node --env-file=.env lesson-2.mts
```

The harness saves one conversation and its event log in `lesson-2.sqlite3`. Start it again in the same directory to continue the conversation. Each request sends the saved messages to the model. Keep the database private.

## [Lesson 3 · How does the model act in the world?](lesson-3.md)

Save [lesson-3.mts](lesson-3.mts) beside your `.env` file.

```sh
node --env-file=.env lesson-3.mts
```

Ask “What time is it?” twice. The terminal shows the model calls and tool events for each run. As in Lesson 2, keep the local database (`lesson-3.sqlite3`) private.

If you used an earlier download, each lesson copies its own history and logs from the old `.sqlite` file on first start. The original file stays intact.

## [Lesson 4 · What happens if Message B comes in while we’re still processing Message A?](lesson-4.md)

Save [lesson-4.mts](lesson-4.mts) beside your `.env` file.

```sh
node --env-file=.env lesson-4.mts
```

Ask “What time is it?” While the clock tool waits five seconds, send “What time will it be an hour after that?” The harness saves the second message immediately and waits for the first run to finish before processing it. Use one CLI at a time and keep `lesson-4.sqlite3` private.

## [Lesson 5 · Can I change my mind while the agent is working?](lesson-5.md)

Save [lesson-5.mts](lesson-5.mts) beside your `.env` file.

```sh
node --env-file=.env lesson-5.mts
```

Ask “What time is it?” When you see `tool_requested`, type `/steer Actually, give me the time in 24-hour format.` Compare the `run_id` values with a second try without `/steer`. Use one CLI at a time and keep `lesson-5.sqlite3` private.

## [Lesson 6 · Can I keep talking to the agent while it searches?](lesson-6.md)

Save [lesson-6.mts](lesson-6.mts) beside your `.env` file. Keep `OPENAI_API_KEY` in that file and add `GEMINI_API_KEY` for Google Search grounding.

```sh
node --env-file=.env lesson-6.mts
```

Paste the three questions from [the exercise](lesson-6.md#try-it-out) together. Follow each search’s `call_id` from `tool_requested` to `search_result_queued` and the new run that answers it. Use one CLI at a time and keep `lesson-6.sqlite3` private.

## [Lesson 7 · How do we give our agent a personality?](lesson-7.md)

Save [lesson-7.mts](lesson-7.mts) beside your `.env` file. In the same directory, create a folder called `cedar-and-loom` and save [AGENTS.md](cedar-and-loom/AGENTS.md) in it. You only need `GEMINI_API_KEY` if you use the search tool.

```sh
node --env-file=.env lesson-7.mts
```

Ask “I’m trying to wear more color. Should I buy a fifth black sweater?” Try [the rest of the exercise](lesson-7.md#try-it-out) and compare `input_tokens` with `cached_tokens` as the conversation grows. Use one CLI at a time and keep `lesson-7.sqlite3` private.

## [Lesson 8 · Can I show the agent what I’m wearing?](lesson-8.md)

Save [lesson-8.mts](lesson-8.mts) beside your `.env` file and keep [cedar-and-loom/AGENTS.md](cedar-and-loom/AGENTS.md) from Lesson 7. You only need `OPENAI_API_KEY` for this exercise.

```sh
npm install --no-save --package-lock=false --ignore-scripts sharp@0.35.3
node --env-file=.env lesson-8.mts
```

Use `/image` followed by a JPEG or PNG file path, then type your question on the next line. [Try a follow-up](lesson-8.md#try-it-out) and compare the image counts. Keep `lesson-8.sqlite3` private. It contains your photos and conversation.

## [Lesson 9 · How can our agent know about products we’ve never put online?](lesson-9.md)

Save [`lesson-9.mts`](./lesson-9.mts) beside your `.env` file. In the same directory, make a folder called `cedar-and-loom` and save [`AGENTS.md`](./cedar-and-loom/AGENTS.md) and [`catalog.json`](./cedar-and-loom/catalog.json) in it. You only need `OPENAI_API_KEY` for this exercise.

```sh
npm install --no-save --package-lock=false --ignore-scripts sharp@0.35.3
node --env-file=.env lesson-9.mts
```

Ask which anorak folds into its own pouch. Check the query and matching SKUs, then [try a follow-up](lesson-9.md#try-it-out). Use one CLI at a time and keep `lesson-9.sqlite3` private. It contains your photos and conversation.

## [Lesson 10 · How do I find something when I don’t know what it’s called?](lesson-10.md)

Save [`lesson-10.mts`](./lesson-10.mts) beside your `.env` file. In the same directory, make a folder called `cedar-and-loom` and save [`AGENTS.md`](./cedar-and-loom/AGENTS.md) and [`catalog.json`](./cedar-and-loom/catalog.json) in it. You only need `OPENAI_API_KEY` for this exercise.

Run `--index` once before you start the CLI. This sends the twelve fictional product descriptions, names, colors and materials to OpenAI and saves the embeddings in SQLite.

```sh
npm install --no-save --package-lock=false --ignore-scripts sharp@0.35.3
node --env-file=.env lesson-10.mts --index
node --env-file=.env lesson-10.mts
```

[Try the two searches](lesson-10.md#try-it-out) and compare the first matching SKU with the agent’s recommendation. Use one CLI at a time and keep `lesson-10.sqlite3` private. It contains your photos and conversation as well as the product embeddings.

Read the walkthroughs here on GitHub in [Lesson 1](lesson-1.md), [Lesson 2](lesson-2.md), [Lesson 3](lesson-3.md), [Lesson 4](lesson-4.md), [Lesson 5](lesson-5.md), [Lesson 6](lesson-6.md), [Lesson 7](lesson-7.md), [Lesson 8](lesson-8.md), [Lesson 9](lesson-9.md) and [Lesson 10](lesson-10.md).
